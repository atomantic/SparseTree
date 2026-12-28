/**
 * Command-line AI providers must receive prompts as literal text, never as shell
 * input. Runs the real toolkit runner against a stub CLI in a temporary folder.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.js';
import { initAIToolkit } from '../../../server/src/services/ai-toolkit.service.js';
import { aiDiscoveryService } from '../../../server/src/services/ai-discovery.service.js';
import { databaseService } from '../../../server/src/services/database.service.js';
import { favoritesService } from '../../../server/src/services/favorites.service.js';
import { idMappingService } from '../../../server/src/services/id-mapping.service.js';

const STUB = `
const fs = require('fs');
fs.writeFileSync(process.env.CAPTURE, JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));
if (process.env.HANG) setInterval(() => {}, 1000);
else console.log(JSON.stringify([{ personId: 'P1', whyInteresting: 'stub', suggestedTags: [], confidence: 'high' }]));
`;

const FIXED_ARGS = ['', 'has space', "it's"];

describe.skipIf(process.platform === 'win32')('command-line AI provider quoting', () => {
  let dir: string;
  let capture: string;
  let marker: string;
  let toolkit: ReturnType<typeof initAIToolkit>;

  const received = () => JSON.parse(readFileSync(capture, 'utf-8')) as { pid: number; args: string[] };
  const hostile = () => [
    `line one\nline "two" it's $(touch ${marker})`,
    `\`touch ${marker}\` | touch ${marker}; touch ${marker} & echo > ${marker} (end) $HOME '\\'' !`,
  ].join('\n');

  const writeProvider = (envVars: Record<string, string> = {}) => writeFileSync(join(dir, 'providers.json'), JSON.stringify({
    activeProvider: 'stub',
    providers: {
      stub: {
        id: 'stub', name: 'Stub CLI', type: 'cli', enabled: true, command: 'node', timeout: 30000,
        args: [join(dir, 'stub.cjs'), ...FIXED_ARGS],
        envVars: { CAPTURE: capture, ...envVars },
      },
    },
  }));

  const mockRecords = (person: Record<string, unknown>) => {
    vi.spyOn(favoritesService, 'getFavoritesInDatabase').mockResolvedValue([]);
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(false);
    vi.spyOn(databaseService, 'getDatabase').mockResolvedValue({ P1: person } as never);
    vi.spyOn(idMappingService, 'getExternalId').mockResolvedValue(undefined as never);
  };

  const run = async (prompt: string, timeout = 30000) => {
    const { runner } = toolkit.services;
    const { runId, provider } = await runner.createRun({ providerId: 'stub', prompt });
    let complete!: (metadata: { success: boolean }) => void;
    const done = new Promise<{ success: boolean }>(resolve => { complete = resolve; });
    await runner.executeCliRun(runId, provider, prompt, dir, undefined, complete, timeout);
    return { runId, done };
  };

  const expectStopped = async (pid: number) => {
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-quoting-'));
    capture = join(dir, 'capture.json');
    marker = join(dir, 'injected');
    writeFileSync(join(dir, 'stub.cjs'), STUB);
    toolkit = initAIToolkit(null, dir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(capture, { force: true });
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('passes the prompt and provider arguments through unchanged', async () => {
    writeProvider();
    const prompt = hostile();

    await expect((await run(prompt)).done).resolves.toMatchObject({ success: true });

    expect(received().args).toEqual([...FIXED_ARGS, prompt]);
    expect(existsSync(marker)).toBe(false);
  });

  it('does not run commands from records during quick discovery', async () => {
    writeProvider();
    const bio = hostile();
    mockRecords({ name: `Ann | touch ${marker}`, bio, birth: { place: 'Town (old)' } });

    const result = await aiDiscoveryService.quickDiscovery('test-db');

    expect(result.candidates).toMatchObject([{ personId: 'P1', whyInteresting: 'stub' }]);
    expect(received().args.at(-1)).toContain(`bio:${bio.substring(0, 200)}`);
    expect(existsSync(marker)).toBe(false);
  });

  it('returns candidates for ordinary records', async () => {
    writeProvider();
    mockRecords({ name: 'Ann Example', lifespan: '1800-1870' });

    const result = await aiDiscoveryService.quickDiscovery('test-db');

    expect(result.candidates).toMatchObject([{ personId: 'P1', name: 'Ann Example' }]);
  });

  it('does not run commands sent through POST /api/runs', async () => {
    writeProvider();
    const prompt = hostile();
    const app = createApp({ env: { HOST: 'localhost' }, aiToolkit: toolkit, clientDist: '/nonexistent-client-dist' });

    const response = await request(app).post('/api/runs').send({ providerId: 'stub', prompt }).expect(202);
    await vi.waitFor(async () => {
      await expect(toolkit.services.runner.getRun(response.body.runId)).resolves.toMatchObject({ success: true });
    });

    expect(received().args).toEqual([...FIXED_ARGS, prompt]);
    expect(existsSync(marker)).toBe(false);
  });

  it('stops the provider process when a run is cancelled', async () => {
    writeProvider({ HANG: '1' });
    const { runId, done } = await run('wait');
    await vi.waitFor(() => expect(received().pid).toBeGreaterThan(0));

    await expect(toolkit.services.runner.stopRun(runId)).resolves.toBe(true);

    await expect(done).resolves.toMatchObject({ success: false });
    await expectStopped(received().pid);
  });

  it('stops the provider process when a run times out', async () => {
    writeProvider({ HANG: '1' });
    const { done } = await run('wait', 2000);

    await expect(done).resolves.toMatchObject({ success: false });
    await expectStopped(received().pid);
  });

  it('refuses command-line runs on Windows without leaving a run behind', async () => {
    writeProvider();
    const runsBefore = readdirSync(join(dir, 'runs'));
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const attempt = toolkit.services.runner.createRun({ providerId: 'stub', prompt: 'x' });

    await expect(attempt).rejects.toThrow('not supported on Windows')
      .finally(() => Object.defineProperty(process, 'platform', platform));
    expect(readdirSync(join(dir, 'runs'))).toEqual(runsBefore);
  });
});
