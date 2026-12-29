import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createAiProvidersRouter } from '../../../server/src/routes/ai-providers.routes.ts';
import { createAiRunsRouter } from '../../../server/src/routes/ai-runs.routes.ts';
import { createAiProvidersService } from '../../../server/src/services/ai-providers.service.ts';
import { createAiRunner } from '../../../server/src/services/ai-runner.service.ts';

const LEGACY_RUN_ID = '150e8400-e29b-41d4-a716-446655440000';
const KEY = 'synthetic-provider-key';

describe('AI provider and run API', () => {
  let directory: string;
  let endpoint: string;
  let server: Server;
  let app: ReturnType<typeof createApp>;
  let status: number;
  let requests: Array<{ route: string | undefined; auth: string | undefined; body: string }>;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sparsetree-ai-'));
    status = 200;
    requests = [];
    server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push({ route: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks).toString('utf8') });
      if (req.url?.endsWith('/models')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
        return;
      }
      res.statusCode = status;
      if (status === 429) {
        res.setHeader('Retry-After', '90');
        res.end(KEY);
        return;
      }
      res.setHeader('Content-Type', 'text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"Ada ');
      res.end('Example"}}]}\r\n\r\ndata: [DONE]');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const providers = createAiProvidersService(directory);
    const runner = createAiRunner(directory);
    app = createApp({
      env: { HOST: 'localhost' }, clientDist: '/nonexistent-client-dist',
      routers: { aiProviders: createAiProvidersRouter(providers), aiRuns: createAiRunsRouter(providers, runner) },
    });
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });

  const input = () => ({
    name: 'Test API', type: 'api', endpoint, apiKey: KEY, defaultModel: 'mock-model',
  });

  it('keeps provider and run request validation', async () => {
    const invalidProvider = await request(app).post('/api/providers').send({
      ...input(), endpoint: 'https://user:password@example.com/v1',
    }).expect(400);
    expect(invalidProvider.body.error).toBe('Enter an HTTP or HTTPS API base URL.');
    const created = await request(app).post('/api/providers').send({ ...input(), name: '  Trimmed  ', ignored: true }).expect(201);
    expect(created.body.name).toBe('Trimmed');
    expect(created.body.ignored).toBeUndefined();

    await request(app).post('/api/runs').send({ providerId: '', prompt: 'hello' }).expect(400);
    await request(app).post('/api/runs').send({ providerId: created.body.id, prompt: '', timeout: 100 }).expect(400);
    await request(app).post('/api/runs').send({ providerId: created.body.id, prompt: 'hello', timeout: 0 }).expect(400);
  });

  it('keeps the key on edits and only reports whether it is saved', async () => {
    const created = await request(app).post('/api/providers').send(input()).expect(201);
    const id = created.body.id as string;
    const path = `/api/providers/${id}`;
    const edited = await request(app).put(path).send({ name: 'Renamed API' }).expect(200);
    const active = await request(app).put('/api/providers/active').send({ id }).expect(200);
    const current = await request(app).get('/api/providers/active').expect(200);
    const specific = await request(app).get(path).expect(200);
    const list = await request(app).get('/api/providers').expect(200);
    const refreshed = await request(app).post(`${path}/refresh-models`).expect(200);
    const tested = await request(app).post(`${path}/test`).expect(200);

    for (const response of [created, edited, active, current, specific, refreshed, list]) {
      expect(response.text).not.toContain(KEY);
      expect(response.text).not.toContain('"apiKey"');
      expect(response.text).toContain('"hasApiKey":true');
    }
    expect(tested.body).toMatchObject({ success: true, models: ['mock-model'] });
    expect(tested.text).not.toContain(KEY);
    expect(refreshed.body.models).toEqual(['mock-model']);
    expect(requests.map(call => call.auth)).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`]);

    const config = join(directory, 'providers.json');
    expect(JSON.parse(await readFile(config, 'utf8')).providers[id]).toMatchObject({ apiKey: KEY, name: 'Renamed API' });
    if (process.platform !== 'win32') expect((await stat(config)).mode & 0o777).toBe(0o600);
  });

  it('keeps concurrent provider edits and reads existing toolkit files', async () => {
    const config = {
      activeProvider: 'legacy',
      providers: {
        legacy: {
          ...input(), id: 'legacy', enabled: true, envVars: { EXISTING: 'saved' },
          fallbackProvider: 'another-provider',
        },
      },
    };
    await writeFile(join(directory, 'providers.json'), JSON.stringify(config));
    const runDir = join(directory, 'runs', LEGACY_RUN_ID);
    await mkdir(runDir, { recursive: true });
    await writeFile(join(runDir, 'metadata.json'), JSON.stringify({
      id: LEGACY_RUN_ID, type: 'ai', providerId: 'legacy', providerName: 'Legacy provider', source: 'devtools',
      startTime: '2025-05-01T12:00:00Z', outputSize: 14, success: true, workspacePath: '/synthetic-workspace',
      errorDetails: KEY,
    }));
    await writeFile(join(runDir, 'prompt.txt'), 'A saved prompt');
    await writeFile(join(runDir, 'output.txt'), `A saved answer with an echoed key: ${KEY}`);

    const path = '/api/providers/legacy';
    const loaded = await request(app).get(path).expect(200);
    expect(loaded.body).toMatchObject({ id: 'legacy', name: 'Test API', hasApiKey: true });
    expect(loaded.body.envVars).toBeUndefined();
    await Promise.all([
      request(app).put(path).send({ name: 'Renamed' }).expect(200),
      request(app).put(path).send({ lightModel: 'small' }).expect(200),
    ]);
    expect(JSON.parse(await readFile(join(directory, 'providers.json'), 'utf8')).providers.legacy).toMatchObject({
      apiKey: KEY, name: 'Renamed', lightModel: 'small', envVars: { EXISTING: 'saved' }, fallbackProvider: 'another-provider',
    });

    const result = await request(app).get('/api/runs').expect(200);
    expect(result.body).toMatchObject({ total: 1, runs: [{ id: LEGACY_RUN_ID, success: true }] });
    expect(result.text).not.toContain(KEY);
    const prompt = await request(app).get(`/api/runs/${LEGACY_RUN_ID}/prompt`).expect(200);
    const output = await request(app).get(`/api/runs/${LEGACY_RUN_ID}/output`).expect(200);
    expect(prompt.text).toBe('A saved prompt');
    expect(output.text).toBe('A saved answer with an echoed key: [redacted]');
    await request(app).get('/api/runs/not-a-run/output').expect(404);
  });

  it('uses the requested provider and exposes its completed run through the page routes', async () => {
    const provider = await request(app).post('/api/providers').send(input()).expect(201);
    const response = await request(app).post('/api/runs').send({
      providerId: provider.body.id, prompt: 'Find an ancestor',
    }).expect(202);
    const path = `/api/runs/${response.body.runId}`;
    await vi.waitFor(async () => {
      const detail = await request(app).get(path).expect(200);
      expect(detail.body).toMatchObject({ success: true, isActive: false, providerId: provider.body.id });
      expect(detail.text).not.toContain(KEY);
    });
    const output = await request(app).get(`${path}/output`).expect(200);
    expect(output.text).toBe('Ada Example');
    expect(requests).toEqual([{
      route: '/v1/chat/completions', auth: `Bearer ${KEY}`,
      body: JSON.stringify({ model: 'mock-model', messages: [{ role: 'user', content: 'Find an ancestor' }], stream: true }),
    }]);
    await request(app).delete(path).expect(204);
    await request(app).get(path).expect(404);
  });

  it('keeps a 429 on the selected provider and never sends the prompt to another provider', async () => {
    status = 429;
    const provider = await request(app).post('/api/providers').send(input()).expect(201);
    await request(app).post('/api/providers').send({
      ...input(), name: 'Other API', endpoint: `${endpoint}/fallback`, apiKey: 'separate-provider-key',
    }).expect(201);

    for (let i = 0; i < 2; i++) {
      const response = await request(app).post('/api/runs').send({
        providerId: provider.body.id, prompt: 'Selected family records',
      }).expect(202);
      await vi.waitFor(async () => {
        const detail = await request(app).get(`/api/runs/${response.body.runId}`).expect(200);
        expect(detail.body).toMatchObject({ success: false, error: expect.stringContaining('Retry after') });
        expect(detail.text).not.toContain(KEY);
      });
    }
    expect(requests.map(call => [call.route, call.auth])).toEqual([['/v1/chat/completions', `Bearer ${KEY}`]]);
  });
});
