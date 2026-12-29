import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createAiRunsRouter } from '../../../server/src/routes/ai-runs.routes.ts';
import { aiDiscoveryService } from '../../../server/src/services/ai-discovery.service.ts';
import { aiProvidersService, createAiProvidersService } from '../../../server/src/services/ai-providers.service.ts';
import { aiRunner, createAiRunner } from '../../../server/src/services/ai-runner.service.ts';
import type { AiProvider } from '../../../server/src/services/ai-provider-transport.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { favoritesService } from '../../../server/src/services/favorites.service.ts';
import { idMappingService } from '../../../server/src/services/id-mapping.service.ts';

const STUB = `
const fs = require('node:fs');
if (process.env.HANG) process.on('SIGTERM', () => {});
fs.writeFileSync(process.env.CAPTURE, JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));
if (process.env.HANG) {
  setInterval(() => {}, 1000);
} else {
  console.log(JSON.stringify([{ personId: 'P1', whyInteresting: 'stub', suggestedTags: [], confidence: 'high' }]));
}
`;

const FIXED_ARGS = ['', 'has space', "it's"];
const PROMPT = 'Line one\nLine "two"; $' + '() is punctuation.';

describe('command-line AI providers', () => {
  let dir: string;
  let capture: string;
  let runner: ReturnType<typeof createAiRunner>;
  let providers: ReturnType<typeof createAiProvidersService>;
  let provider: AiProvider;

  const received = () => JSON.parse(readFileSync(capture, 'utf8')) as { pid: number; args: string[] };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-cli-'));
    capture = join(dir, 'capture.json');
    const script = join(dir, 'stub.cjs');
    writeFileSync(script, STUB);
    runner = createAiRunner(dir);
    providers = createAiProvidersService(dir);
    provider = {
      id: 'stub', name: 'Stub CLI', type: 'cli', enabled: true, command: process.execPath,
      args: [script, ...FIXED_ARGS], envVars: { CAPTURE: capture },
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('passes the prompt and configured arguments unchanged through the prompt runner', async () => {
    await providers.create(provider);
    const app = createApp({
      env: { HOST: 'localhost' }, clientDist: '/nonexistent-client-dist',
      routers: { aiRuns: createAiRunsRouter(providers, runner) },
    });

    const response = await request(app).post('/api/runs').send({ providerId: 'stub', prompt: PROMPT }).expect(202);
    await vi.waitFor(async () => {
      const detail = await request(app).get(`/api/runs/${response.body.runId}`).expect(200);
      expect(detail.body).toMatchObject({ success: true, isActive: false });
    });
    expect(received().args).toEqual([...FIXED_ARGS, PROMPT]);
    const output = await request(app).get(`/api/runs/${response.body.runId}/output`).expect(200);
    expect(JSON.parse(output.text)).toMatchObject([{ personId: 'P1' }]);
  });

  it('preserves genealogy text and keeps ordinary discovery transcripts in memory', async () => {
    vi.stubEnv('ENABLE_AI_DEBUG', '0');
    vi.spyOn(aiProvidersService, 'getActive').mockResolvedValue(provider);
    vi.spyOn(aiRunner, 'run').mockImplementation(runner.run);
    vi.spyOn(favoritesService, 'getFavoritesInDatabase').mockResolvedValue([]);
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(false);
    vi.spyOn(databaseService, 'getDatabase').mockResolvedValue({
      P1: { name: 'Ann Example', bio: PROMPT, lifespan: '1800-1870' },
    } as never);
    vi.spyOn(idMappingService, 'getExternalId').mockResolvedValue(null);

    try {
      const result = await aiDiscoveryService.quickDiscovery('test-db');
      expect(result.candidates).toMatchObject([{ personId: 'P1', name: 'Ann Example' }]);
      expect(received().args).toHaveLength(FIXED_ARGS.length + 1);
      expect(received().args.at(-1)).toContain(`bio:${PROMPT}`);
      expect(existsSync(join(dir, 'runs'))).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(['abort', 'timeout'] as const)('waits for a child process to exit after %s and records failure', async mode => {
    provider.envVars!.HANG = '1';
    const controller = new AbortController();
    const { runId, done } = runner.run({
      provider, prompt: 'Wait', signal: controller.signal, timeoutMs: mode === 'timeout' ? 1000 : 30_000,
    });
    await vi.waitFor(() => expect(received().pid).toBeGreaterThan(0));
    if (mode === 'abort') controller.abort();

    const error = mode === 'abort' ? 'cancelled' : 'timed out';
    await expect(done).resolves.toMatchObject({ metadata: { success: false, error: expect.stringContaining(error) } });
    await expect(runner.get(runId)).resolves.toMatchObject({ success: false });
    expect(() => process.kill(received().pid, 0)).toThrow();
  }, 10_000);
});
