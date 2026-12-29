import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import request from 'supertest';
import { createRouter } from '../../../server/src/lib/http.ts';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { browserService } from '../../../server/src/services/browser.service.ts';

const clientDist = mkdtempSync(path.join(tmpdir(), 'sparsetree-ui-'));
writeFileSync(path.join(clientDist, 'index.html'), '<html>built ui</html>');
afterAll(() => rmSync(clientDist, { recursive: true, force: true }));

const handler = vi.fn();
const aiRouter = createRouter().use((_req, res) => {
  handler();
  res.json({ success: true });
});
const makeApp = (env: NodeJS.ProcessEnv = {}) => createApp({
  env,
  clientDist,
  routers: { aiProviders: aiRouter, aiRuns: aiRouter },
});

const local = '127.0.0.1:6374';

describe('token-free request origin check', () => {
  beforeEach(() => handler.mockClear());

  it.each(['/api/databases', '/api/providers', '/api/runs', '/', '/tree/abc'])('rejects a foreign Host on %s', async route => {
    await request(makeApp()).get(route).set('Host', 'rebound.example:6374').expect(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(['', 'localhost.example', '127.0.0.1.example', 'evil@localhost', '192.168.1.5:6374'])('rejects the Host %j', async host => {
    await request(makeApp()).get('/api/health').set('Host', host).expect(403);
  });

  it.each([
    'https://hostile.example', 'null', 'http://localhost:8080', 'https://localhost:6373', 'file://'
  ])('rejects a POST with Origin %s before the AI handler', async origin => {
    for (const route of ['/api/providers', '/api/runs', '/API/runs']) {
      await request(makeApp()).post(route).set('Host', local).set('Origin', origin)
        .set('Sec-Fetch-Site', 'cross-site').expect(403);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects a foreign preflight', async () => {
    await request(makeApp()).options('/api/runs').set('Host', local)
      .set('Origin', 'https://hostile.example').expect(403);
  });

  it('rejects a cross-site POST without an Origin before downloading a portrait', async () => {
    const connect = vi.spyOn(browserService, 'isConnected');
    await request(makeApp()).post('/api/browser/scrape/person-id').set('Host', local)
      .set('Sec-Fetch-Site', 'cross-site').expect(403);
    expect(connect).not.toHaveBeenCalled();
    connect.mockRestore();
  });

  it.each([
    // Vite proxy: Host is rewritten to the target, Origin is the UI's.
    ['localhost:6374', 'http://localhost:6373', 'same-origin'],
    ['localhost:6374', 'http://127.0.0.1:6373', 'same-origin'],
    ['localhost:6374', 'http://[::1]:6373', undefined],
    // Vite preview or a fallback dev port.
    ['localhost:6374', 'http://localhost:4173', 'same-origin'],
    // Built UI served by the API.
    ['localhost:6374', 'http://localhost:6374', 'same-origin'],
    [local, `http://${local}`, undefined],
    ['[::1]:6374', 'http://[::1]:6374', undefined],
    // curl, scripts and typed addresses.
    [local, undefined, undefined],
    ['localhost', undefined, 'none']
  ])('accepts Host %s, Origin %s, Sec-Fetch-Site %s', async (host, origin, site) => {
    for (const method of ['get', 'post'] as const) {
      const pending = request(makeApp())[method]('/api/runs').set('Host', host);
      if (origin) pending.set('Origin', origin);
      if (site) pending.set('Sec-Fetch-Site', site);
      await pending.expect(200);
    }
  });

  it('accepts a configured non-loopback origin', async () => {
    await request(makeApp({ CORS_ORIGIN: 'https://tree.example' })).post('/api/runs')
      .set('Host', local).set('Origin', 'https://tree.example').expect(200);
  });

  it('serves the built UI when followed from another site', async () => {
    await request(makeApp()).get('/').set('Host', local).set('Sec-Fetch-Site', 'cross-site').expect(200);
  });

  it('leaves token-authenticated requests under a proxy hostname alone', async () => {
    await request(makeApp({ SPARSETREE_API_TOKEN: 'test-api-token' })).post('/api/runs')
      .set('Host', 'proxy.example').set('Origin', 'https://other.example')
      .set('Authorization', 'Bearer test-api-token').expect(200);
  });
});
