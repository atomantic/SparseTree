import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../../../.browser/start.sh');
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// The script runs from a scratch copy (it derives its profile directory from its
// own location) with every external command stubbed, so it never reaches a real
// browser, opener or network port.
let root: string;
let bin: string;

const log = () => fs.existsSync(path.join(root, 'log')) ? fs.readFileSync(path.join(root, 'log'), 'utf-8') : '';

function stub(name: string, body = '') {
  fs.writeFileSync(path.join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${root}/log"\n${body}\n`, { mode: 0o755 });
}

function run(env: Record<string, string> = {}) {
  return spawnSync('/bin/bash', [path.join(root, 'start.sh')], {
    encoding: 'utf-8',
    timeout: 20000,
    env: { PATH: bin, CDP_PORT: '1', SHARED_CDP_PORTS: '2', UI_PORT: '3', ...env },
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-start-'));
  bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  // Point the macOS install location into the scratch directory.
  const script = fs.readFileSync(SCRIPT, 'utf-8').replaceAll(MAC_CHROME, path.join(root, 'mac-chrome'));
  fs.writeFileSync(path.join(root, 'start.sh'), script);
  for (const tool of ['dirname', 'mkdir']) {
    const source = ['/usr/bin', '/bin'].map(dir => path.join(dir, tool)).find(file => fs.existsSync(file))!;
    fs.symlinkSync(source, path.join(bin, tool));
  }
  // UI is always up; CDP probes succeed only when SHARED_UP is set.
  stub('curl', 'case "$*" in */json/version*) [ -n "$SHARED_UP" ] ;; esac');
  stub('sleep');
  stub('uname', 'echo "${OS_NAME:-Linux}"');
  stub('open');
  stub('xdg-open');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('.browser/start.sh', () => {
  it.each(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'])('finds %s on PATH', name => {
    stub(name);

    expect(run().status).toBe(0);
    expect(log()).toContain(`${name} --remote-debugging-port=1`);
  });

  it('prefers CHROME, then the macOS install, over PATH', () => {
    stub('chromium');
    stub('custom');
    fs.writeFileSync(path.join(root, 'mac-chrome'), `#!/bin/bash\necho "mac $*" >> "${root}/log"\n`, { mode: 0o755 });

    run();
    expect(log()).toContain('mac --remote-debugging-port=1');
    run({ CHROME: path.join(bin, 'custom') });
    expect(log()).toContain('custom --remote-debugging-port=1');
    expect(log()).not.toContain('chromium ');
  });

  it.each([
    [{}, 'No Chrome or Chromium found'],
    [{ CHROME: '/nonexistent/chrome' }, 'CHROME is not an executable'],
  ])('fails before starting anything with %j', (env, message) => {
    const result = run(env);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(log()).not.toContain('localhost:3');
  });

  it.each([['Linux', 'xdg-open'], ['Darwin', 'open']])('opens the app for a shared browser on %s', (os, opener) => {
    const result = run({ SHARED_UP: '1', OS_NAME: os });

    expect(result.status).toBe(0);
    expect(log()).toContain(`\n${opener} http://localhost:3`);
    expect(log().match(/^curl .*$/gm)?.every(line => line.includes('--max-time'))).toBe(true);
  });

  it('skips the app tab without an opener', () => {
    fs.rmSync(path.join(bin, 'xdg-open'));

    const result = run({ SHARED_UP: '1' });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('xdg-open not found');
    expect(log()).not.toContain('localhost:3');
  });

  it('only pauses for a shared browser when OPEN_APP_TAB=0', () => {
    expect(run({ SHARED_UP: '1', OPEN_APP_TAB: '0' }).status).toBe(0);
    expect(log()).toContain('sleep 2');
    expect(log()).not.toContain('localhost:3');
  });

  it('launches without an app tab when OPEN_APP_TAB=0', () => {
    stub('chromium');

    expect(run({ OPEN_APP_TAB: '0' }).status).toBe(0);
    expect(log()).not.toContain('localhost:3');
  });

  it('bounds every UI probe before opening a tab in its own browser', () => {
    stub('chromium');

    run();

    expect(log()).toContain('--user-data-dir=' + path.join(fs.realpathSync(root), 'data') + ' http://localhost:3');
    expect(log().match(/^curl .*$/gm)?.every(line => line.includes('--max-time'))).toBe(true);
  });

  it('probes no shared browser when SHARED_CDP_PORTS is empty', () => {
    stub('chromium');

    run({ SHARED_CDP_PORTS: '', SHARED_UP: '1' });

    expect(log()).not.toContain('/json/version');
    expect(log()).toContain('chromium --remote-debugging-port=1');
  });

  it('accepts comma-separated shared ports', () => {
    run({ SHARED_CDP_PORTS: '2,4', OPEN_APP_TAB: '0' });

    expect(log()).toContain('localhost:2/json/version');
    expect(log()).toContain('localhost:4/json/version');
  });
});
