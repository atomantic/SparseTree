import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';

// Keep the real ./coverage folder out of the test: it may be absent or in use.
const dirs = await vi.hoisted(async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'sparsetree-coverage-'));
  return { root, coverage: join(root, 'coverage'), clientDist: join(root, 'dist') };
});

vi.mock('../../../server/src/services/test-runner.service.ts', async importOriginal => ({
  ...await importOriginal<object>(),
  COVERAGE_DIR: dirs.coverage,
}));

const base = '/api/test-runner/reports/code-coverage';

describe('code coverage report route', () => {
  const app = () => createApp({ env: { HOST: 'localhost' }, clientDist: dirs.clientDist });

  beforeAll(async () => {
    await mkdir(path.join(dirs.coverage, 'server'), { recursive: true });
    await mkdir(dirs.clientDist);
    await writeFile(path.join(dirs.coverage, 'index.html'), '<h1>Coverage</h1>');
    await writeFile(path.join(dirs.coverage, 'base.css'), 'body {}');
    await writeFile(path.join(dirs.coverage, 'server', 'index.html'), '<h1>Server</h1>');
    await writeFile(path.join(dirs.clientDist, 'index.html'), '<h1>SPA</h1>');
  });

  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => rm(dirs.root, { recursive: true, force: true }));

  it('serves the report, its assets and nested pages outside production', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const server = app();
    const index = await request(server).get(`${base}/index.html`).expect(200);
    expect(index.text).toBe('<h1>Coverage</h1>');
    expect(index.headers['content-type']).toBe('text/html; charset=utf-8');
    await request(server).get(`${base}/base.css`).expect('content-type', /^text\/css/).expect(200);
    const nested = await request(server).get(`${base}/server/index.html`).expect(200);
    expect(nested.text).toBe('<h1>Server</h1>');
  });

  it('answers 404 for a missing report file instead of the app shell', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const missing = await request(app()).get(`${base}/missing.html`).expect(404);
    expect(missing.body.success).toBe(false);
  });

  it('is refused in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const refused = await request(app()).get(`${base}/index.html`).expect(403);
    expect(refused.text).not.toContain('Coverage</h1>');
  });
});
