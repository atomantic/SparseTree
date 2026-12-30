import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spawn = vi.fn();
let dataDir: string;

async function loadService() {
  vi.resetModules();
  vi.doMock('child_process', async importOriginal => ({ ...await importOriginal<object>(), spawn }));
  vi.doMock('../../../server/src/utils/paths.ts', () => ({ DATA_DIR: dataDir }));
  return (await import('../../../server/src/services/browser.service.ts')).browserService;
}

const configFile = () => path.join(dataDir, 'browser-config.json');

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-config-'));
  vi.stubEnv('CDP_PORT', undefined);
  vi.stubEnv('SHARED_CDP_PORTS', undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  spawn.mockReset();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('browser config environment defaults', () => {
  it.each([
    [undefined, undefined, 9920, [5556]],
    ['1234', '2000, 2001 2000', 1234, [2000, 2001]],
    ['0', 'abc 70000 -1', 9920, [5556]],
    ['12.5', '2000,abc,1e3', 9920, [2000]],
    ['65536', '', 9920, []],
    [' 65535 ', '  ', 65535, []],
  ])('parses CDP_PORT=%j SHARED_CDP_PORTS=%j', async (cdp, shared, cdpPort, sharedCdpPorts) => {
    vi.stubEnv('CDP_PORT', cdp);
    vi.stubEnv('SHARED_CDP_PORTS', shared);

    expect((await loadService()).getConfig()).toMatchObject({ cdpPort, sharedCdpPorts });
  });

  it('prefers saved values over the environment', async () => {
    fs.writeFileSync(configFile(), JSON.stringify({ cdpPort: 3000, sharedCdpPorts: [3001] }));
    vi.stubEnv('CDP_PORT', '1234');
    vi.stubEnv('SHARED_CDP_PORTS', '2000');

    expect((await loadService()).getConfig()).toMatchObject({ cdpPort: 3000, sharedCdpPorts: [3001] });
  });

  it('does not save environment defaults when another setting changes', async () => {
    vi.stubEnv('CDP_PORT', '1234');
    const service = await loadService();

    expect(service.updateConfig({ autoConnect: false })).toMatchObject({ cdpPort: 1234, autoConnect: false });
    expect(JSON.parse(fs.readFileSync(configFile(), 'utf-8'))).toEqual({ autoConnect: false });
  });
});

describe('launchBrowser', () => {
  async function launch(emit: (child: EventEmitter) => void = () => undefined) {
    const service = await loadService();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unreachable')));
    spawn.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
      setTimeout(() => emit(child), 10);
      return child;
    });
    vi.useFakeTimers();
    const result = service.launchBrowser();
    await vi.advanceTimersByTimeAsync(2000);
    return result;
  }

  it('passes the configured ports to the script and suppresses the app tab', async () => {
    vi.stubEnv('CDP_PORT', '1234');
    vi.stubEnv('SHARED_CDP_PORTS', '2000,2001');

    await launch();

    expect(spawn.mock.calls[0][2].env).toMatchObject({
      CDP_PORT: '1234', SHARED_CDP_PORTS: '2000 2001', OPEN_APP_TAB: '0'
    });
  });

  it('passes an empty shared port list through as empty', async () => {
    vi.stubEnv('SHARED_CDP_PORTS', '');

    await launch();

    expect(spawn.mock.calls[0][2].env.SHARED_CDP_PORTS).toBe('');
  });

  it.each([
    ['spawn error', (child: EventEmitter) => child.emit('error', new Error('spawn EACCES')), 'spawn EACCES'],
    ['non-zero exit', (child: EventEmitter) => child.emit('exit', 1), 'exit code 1'],
  ])('reports a %s from the start script', async (_name, emit, reason) => {
    const result = await launch(emit);

    expect(result).toMatchObject({ success: false, message: expect.stringContaining(reason) });
  });
});
