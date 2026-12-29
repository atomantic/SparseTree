import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createServerApp, type ServerApp, type Request, type Response } from '../../../server/src/lib/http.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  LONG_REQUEST_TIMEOUT_MS,
  ROUTER_TIMEOUT_MS,
  requestTimeout,
  resolveRouterTimeout,
} from '../../../server/src/middleware/requestTimeout.ts';

vi.mock('../../../server/src/lib/logger.ts', () => ({
  logger: { warn: vi.fn() },
}));

const AUTOMATION_ROUTERS = [
  '/api/sync',
  '/api/browser',
  '/api/augment',
  '/api/scrape-providers',
  '/api/ancestry-hints',
  '/api/ancestry-update',
  '/api/ai-discovery',
] as const;

const MOUNTED_ROUTERS = [
  '/api/providers',
  '/api/runs',
  '/api/databases',
  '/api/persons',
  '/api/search',
  '/api/path',
  '/api/indexer',
  '/api/export',
  '/api/browser',
  '/api/augment',
  '/api/scrape-providers',
  '/api/gedcom',
  '/api/sync',
  '/api/favorites',
  '/api/ancestry-tree',
  '/api/ai-discovery',
  '/api/test-runner',
  '/api/integrity',
  '/api/ancestry-hints',
  '/api/ancestry-update',
  '/api/map',
  '/api/audit',
  '/api/verify',
  '/api/deaths',
  '/api',
] as const;

const appSource = readFileSync(
  fileURLToPath(new URL('../../../server/src/app.ts', import.meta.url)),
  'utf8',
);

const servers: http.Server[] = [];

const listen = (app: ServerApp) => new Promise<http.Server>((resolve) => {
  const server = http.createServer(app);
  servers.push(server);
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const get = (
  server: http.Server,
  path: string,
  headers?: http.OutgoingHttpHeaders,
  timeoutMs = 1500,
) => new Promise<{ status: number; body: string; contentType: string }>((resolve, reject) => {
  const address = server.address() as AddressInfo;
  let settled = false;
  const finish = (fn: () => void) => {
    if (settled) return;
    settled = true;
    fn();
  };
  const req = http.request(
    new URL(path, `http://127.0.0.1:${address.port}`),
    { headers },
    (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => finish(() => resolve({
        status: res.statusCode ?? 0,
        body: Buffer.concat(chunks).toString('utf8'),
        contentType: String(res.headers['content-type'] ?? ''),
      })));
    },
  );
  req.setTimeout(timeoutMs, () => req.destroy(new Error('request hung')));
  req.on('error', (error) => finish(() => reject(error)));
  req.end();
});

const fakeRes = () => {
  const res = new EventEmitter() as Response;
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.end = (() => res) as Response['end'];
  res.write = (() => true) as Response['write'];
  res.json = (() => res) as Response['json'];
  res.send = (() => res) as Response['send'];
  res.setHeader = (() => res) as Response['setHeader'];
  res.appendHeader = (() => res) as Response['appendHeader'];
  res.writeHead = (() => res) as Response['writeHead'];
  res.removeHeader = (() => undefined) as Response['removeHeader'];
  res.status = (() => res) as Response['status'];
  return res;
};

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  })));
});

describe('requestTimeout', () => {
  it('returns a fast response without waiting for the timeout', async () => {
    const app = createServerApp();
    app.use(requestTimeout());
    app.get('/fast', (_req, res) => {
      res.status(200).json({ ok: true });
    });
    const server = await listen(app);
    const started = Date.now();
    const response = await get(server, '/fast');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(response.status).toBe(200);
    expect(response.contentType).toContain('application/json');
    expect(JSON.parse(response.body)).toEqual({ ok: true });
  });

  it('sends 504 JSON and drops a late handler response without ERR_HTTP_HEADERS_SENT', async () => {
    const app = createServerApp();
    const problems: unknown[] = [];
    app.use(requestTimeout(80));
    app.get('/slow', (_req, res) => {
      res.on('error', (error) => problems.push(error));
      setTimeout(() => {
        try {
          res.status(200).json({ late: true });
        } catch (error) {
          problems.push(error);
        }
      }, 250);
    });
    const server = await listen(app);
    const response = await get(server, '/slow');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(response.status).toBe(504);
    expect(response.contentType).toContain('application/json');
    expect(JSON.parse(response.body)).toEqual({
      success: false,
      error: 'Request timeout - operation took too long',
      timeout: true,
      path: '/slow',
      method: 'GET',
    });
    expect(response.body).not.toContain('late');
    expect(problems).toEqual([]);
  });

  it('does not throw when headers were already sent', async () => {
    const app = createServerApp();
    const problems: unknown[] = [];
    app.use(requestTimeout(40));
    app.get('/partial', (_req, res) => {
      res.on('error', (error) => problems.push(error));
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.write('partial');
      setTimeout(() => {
        try {
          res.end(' done');
        } catch (error) {
          problems.push(error);
        }
      }, 120);
    });
    const server = await listen(app);
    const response = await get(server, '/partial');
    expect(response.status).toBe(200);
    expect(response.body).toBe('partial done');
    expect(problems).toEqual([]);
  });

  it('skips SSE requests', async () => {
    const app = createServerApp();
    app.use(requestTimeout(40));
    app.get('/events', (_req, res) => {
      setTimeout(() => {
        res.status(200).json({ streamed: true });
      }, 120);
    });
    const server = await listen(app);
    const response = await get(server, '/events', { accept: 'text/event-stream' });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ streamed: true });
  });

  it('does not arm a timer for SSE or websocket upgrades', () => {
    const delays: Array<number | undefined> = [];
    const spy = vi.spyOn(global, 'setTimeout').mockImplementation(((...args: unknown[]) => {
      delays.push(args[1] as number | undefined);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    const next = vi.fn();
    requestTimeout(10)(
      { headers: { accept: 'text/event-stream' }, method: 'GET', path: '/events' } as Request,
      fakeRes(),
      next,
    );
    requestTimeout(10)(
      { headers: { upgrade: 'websocket' }, method: 'GET', path: '/socket' } as Request,
      fakeRes(),
      next,
    );
    expect(next).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([]);
    spy.mockRestore();
  });

  it('passes the default and per-router limits to the timer', () => {
    const delays: number[] = [];
    const spy = vi.spyOn(global, 'setTimeout').mockImplementation(((...args: unknown[]) => {
      delays.push(args[1] as number);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    const next = vi.fn();
    requestTimeout()(
      { headers: {}, method: 'GET', path: '/api/persons' } as Request,
      fakeRes(),
      next,
    );
    requestTimeout(resolveRouterTimeout('/api/browser/scrape'))(
      { headers: {}, method: 'POST', path: '/api/browser/scrape' } as Request,
      fakeRes(),
      next,
    );
    requestTimeout(resolveRouterTimeout('/api/persons/1'))(
      { headers: {}, method: 'GET', path: '/api/persons/1' } as Request,
      fakeRes(),
      next,
    );
    expect(delays).toEqual([
      DEFAULT_REQUEST_TIMEOUT_MS,
      LONG_REQUEST_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
    ]);
    spy.mockRestore();
  });
});

describe('router timeout limits', () => {
  it('gives automation routers five minutes and other routers 30 seconds', () => {
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(LONG_REQUEST_TIMEOUT_MS).toBe(300_000);
    expect(Object.keys(ROUTER_TIMEOUT_MS).sort()).toEqual([...AUTOMATION_ROUTERS].sort());
    for (const mount of AUTOMATION_ROUTERS) {
      expect(ROUTER_TIMEOUT_MS[mount]).toBe(LONG_REQUEST_TIMEOUT_MS);
      expect(resolveRouterTimeout(mount)).toBe(LONG_REQUEST_TIMEOUT_MS);
      expect(resolveRouterTimeout(`${mount}/child`)).toBe(LONG_REQUEST_TIMEOUT_MS);
    }
    expect(resolveRouterTimeout('/api/browsering')).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(resolveRouterTimeout('/api/syncing')).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(resolveRouterTimeout('/api/health')).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(resolveRouterTimeout('/api/browser/navigate?x=1')).toBe(LONG_REQUEST_TIMEOUT_MS);

    // A path with its own body parser is not a router mount.
    const mounted = [...appSource.matchAll(/app\.use\(\s*'([^']+)',(?!\s*jsonBody\()/g)].map((match) => match[1]);
    expect(mounted).toEqual([...MOUNTED_ROUTERS]);
    expect(appSource).toContain(
      "import { requestTimeout, resolveRouterTimeout } from './middleware/requestTimeout.ts';",
    );
    expect(appSource).toMatch(/requestTimeout\(\s*resolveRouterTimeout\(\s*req\.path\s*\)\s*\)/);
    expect(appSource).not.toMatch(/app\.use\(requestTimeout\)/);

    const automation = new Set<string>(AUTOMATION_ROUTERS);
    for (const mount of mounted) {
      const expected = automation.has(mount) ? LONG_REQUEST_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS;
      expect(resolveRouterTimeout(mount)).toBe(expected);
      if (mount !== '/api') {
        expect(resolveRouterTimeout(`${mount}/x`)).toBe(expected);
      }
    }
  });
});
