import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createRouter, createServerApp, formBody, jsonBody, staticFiles, type ErrorRequestHandler, type ServerApp,
} from '../../../server/src/lib/http.ts';
import { createCorsBoundary } from '../../../server/src/middleware/accessBoundary.ts';
import baseline from '../../__fixtures__/http-express-baseline.json';

type Probe = {
  method: 'GET' | 'HEAD' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  data?: string;
  headers?: Record<string, string>;
};

const sendError: ErrorRequestHandler = (error, _req, res, _next) => {
  res.status((error as Error & { status?: number }).status ?? 500).json({ error: error.message });
};

const comparedHeaders = [
  'access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods',
  'cache-control', 'content-type', 'content-length', 'etag', 'last-modified', 'vary',
];

describe('Node HTTP compatibility with the previous Express server', () => {
  let assets: string;
  const app = createServerApp();

  beforeAll(async () => {
    assets = await mkdtemp(join(tmpdir(), 'sparsetree-http-assets-'));
    const epoch = new Date('2000-01-01T00:00:00Z');
    for (const [name, content] of Object.entries({
      'bundle.js': 'console.log("hello");',
      'site.css': 'body { color: red; }',
      'one file.txt': 'with spaces',
      '.hidden': 'private fixture',
      'index.html': '<h1>Index</h1>',
    })) {
      const file = join(assets, name);
      await writeFile(file, content);
      await utimes(file, epoch, epoch);
    }

    await mkdir(join(assets, 'nested'));
    await writeFile(join(assets, 'nested', 'public.txt'), 'nested public asset');
    await writeFile(join(assets, 'nested%2Fpublic.txt'), 'literal percent escape');

    app.use(createCorsBoundary(['http://localhost:6373']));
    app.use(jsonBody({ limit: 64 }));
    const router = createRouter();
    router.get('/item/:id', (req, res) => res.json({ id: req.params.id, query: req.query, path: req.path }));
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      router[method]('/body', (req, res) => res.json({ method: req.method, body: req.body }));
    }
    app.use('/api', router);
    app.use('/api', (req, res) => res.status(404).json({ path: req.path }));
    app.use('/assets', staticFiles(assets));
    app.use(sendError);
  });

  afterAll(async () => {
    await rm(assets, { recursive: true, force: true });
  });

  // Recorded against Express 5.3.0 using the same fixtures before changing the server.
  it.each(baseline as [string, Probe, { status: number; text?: string; headers: Record<string, string> }][])(
    '%s', async (_name, options, expected) => {
      const { method, path, headers = {}, data } = options;
      const call = request(app)[method.toLowerCase() as Lowercase<Probe['method']>](path).set(headers);
      if (data !== undefined) call.send(data);
      const result = await call.expect(expected.status);
      expect(result.headers['x-powered-by']).toBeUndefined();
      if (expected.headers['content-type'] === 'text/html; charset=utf-8' && expected.status === 404) {
        // The plain-text fallback is intentional.
        expect(result.headers['content-type']).toBe('text/plain; charset=utf-8');
        expect(result.text).toBe(`Cannot ${method} ${path}`);
      } else {
        expect(result.text).toBe(expected.text);
        const selected = Object.fromEntries(comparedHeaders.flatMap(name =>
          result.headers[name] === undefined ? [] : [[name, result.headers[name]]]));
        expect(selected).toEqual(expected.headers);
      }
    },
  );

  it('decodes encoded asset paths once', async () => {
    await request(app).get('/assets/nested%2Fpublic.txt').expect(200, 'nested public asset');
    await request(app).get('/assets/nested%252Fpublic.txt').expect(200, 'literal percent escape');
  });

  it('refuses noncanonical names for files within the asset directory', async () => {
    const server = await new Promise<Server>(resolve => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    try {
      const port = (server.address() as AddressInfo).port;
      for (const path of ['/assets/nested/../index.html', '/assets/nested/%2e%2e/index.html',
        '/assets/nested%5Cpublic.txt', '/assets/nested/public.txt%00']) {
        // Send the request target as written so a URL parser cannot normalize it first.
        const status = await new Promise<number | undefined>((resolve, reject) => {
          const outgoing = httpRequest({ port, host: '127.0.0.1', path }, response => {
            response.resume();
            response.on('end', () => resolve(response.statusCode));
          });
          outgoing.on('error', reject);
          outgoing.end();
        });
        expect(status, path).toBe(404);
      }
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

describe('HTTP middleware and streamed input', () => {
  const servers: Server[] = [];

  const listen = async (app: ServerApp) => {
    const server = await new Promise<Server>(resolve => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    servers.push(server);
    return (server.address() as AddressInfo).port;
  };

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    })));
  });

  it('restores the URL, mount path and params after nested routers finish', async () => {
    const app = createServerApp();
    const people = createRouter();
    const details = createRouter();
    const seen: unknown[] = [];
    details.get('/:person', (req, _res, next) => {
      seen.push([req.originalUrl, req.baseUrl, req.url, req.path, req.params, req.query]);
      next();
    });
    people.use('/details', details);
    people.use((req, _res, next) => {
      seen.push([req.baseUrl, req.url, req.path, req.params]);
      next();
    });
    app.use('/people/:tree', people);
    app.use((req, res) => res.json([seen, req.baseUrl, req.url, req.path, req.params]));
    const response = await request(app).get('/people/tree-a/details/Ada?q=one&q=two').expect(200);
    expect(response.body).toEqual([
      [
        ['/people/tree-a/details/Ada?q=one&q=two', '/people/tree-a/details', '/Ada?q=one&q=two', '/Ada', { person: 'Ada' }, { q: ['one', 'two'] }],
        ['/people/tree-a', '/details/Ada?q=one&q=two', '/details/Ada', {}],
      ],
      '', '/people/tree-a/details/Ada?q=one&q=two', '/people/tree-a/details/Ada', {},
    ]);
  });

  it.each(['throw', 'reject', 'next'] as const)('forwards a handler error through %s', async mode => {
    const app = createServerApp();
    const nested = createRouter();
    const failure = new Error(mode);
    const skipped = vi.fn();
    nested.get('/item', (_req, _res, next) => {
      if (mode === 'throw') throw failure;
      if (mode === 'next') return next(failure);
      return (async () => {
        await Promise.resolve();
        throw failure;
      })();
    });
    app.use('/nested', nested);
    app.use(skipped);
    app.use((error: Error, req, res, _next) => res.status(422).json({ message: error.message, baseUrl: req.baseUrl }));
    const response = await request(app).get('/nested/item').expect(422);
    expect(response.body).toEqual({ message: mode, baseUrl: '' });
    expect(skipped).not.toHaveBeenCalled();
  });

  it('advances once when an async handler calls next twice', async () => {
    const app = createServerApp();
    const seen = vi.fn();
    app.get('/once', async (_req, _res, next) => {
      next();
      await Promise.resolve();
      next(new Error('second call'));
    }, async (_req, res) => {
      await Promise.resolve();
      seen();
      res.send('once');
    });
    app.use(sendError);
    await request(app).get('/once').expect(200, 'once');
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('parses a form for the FamilySearch login mock and redirects', async () => {
    const app = createServerApp().use(formBody());
    app.post('/login', (req, res) => {
      expect(req.body).toMatchObject({ userName: 'test user', password: 'testpass' });
      res.redirect('/tree/');
    });
    await request(app).post('/login').type('form').send({ userName: 'test user', password: 'testpass' })
      .expect(302).expect('Location', '/tree/');
  });

  it.each([true, false])('enforces the limit across small chunks (fits: %s)', async fits => {
    const app = createServerApp().use(jsonBody({ limit: 16 }));
    const handler = vi.fn();
    app.post('/body', (req, res) => {
      handler();
      res.json(req.body);
    });
    app.use(sendError);
    const port = await listen(app);
    const text = fits ? '{"text":"12345"}' : '{"text":"123456"}';
    const result = await new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      const outgoing = httpRequest({ port, host: '127.0.0.1', path: '/body', method: 'POST', headers: {
        'Content-Type': 'application/json',
      } }, incoming => {
        const chunks: Buffer[] = [];
        incoming.on('data', chunk => chunks.push(chunk));
        incoming.on('error', reject);
        incoming.on('end', () => resolve({ status: incoming.statusCode, body: Buffer.concat(chunks).toString() }));
      });
      outgoing.on('error', reject);
      void (async () => {
        for (const char of text) {
          outgoing.write(char);
          await new Promise(resolve => setTimeout(resolve, 1));
        }
        outgoing.end();
      })();
    });
    expect(result).toEqual(fits
      ? { status: 200, body: text }
      : { status: 413, body: '{"error":"request entity too large"}' });
    expect(handler).toHaveBeenCalledTimes(fits ? 1 : 0);
  });

  it('stops reading a disconnected upload and handles the next request', async () => {
    const started = vi.fn();
    const handler = vi.fn();
    const app = createServerApp().use((req, _res, next) => {
      req.once('data', started);
      next();
    }, jsonBody());
    app.post('/body', (_req, res) => {
      handler();
      res.send('received');
    });
    const port = await listen(app);
    const outgoing = httpRequest({ port, host: '127.0.0.1', path: '/body', method: 'POST', headers: {
      'Content-Type': 'application/json',
      'Content-Length': 100,
    } });
    const closed = new Promise<void>(resolve => outgoing.on('close', resolve));
    outgoing.on('error', () => {});
    outgoing.write('{"text":"part');
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    outgoing.destroy();
    await closed;
    expect(handler).not.toHaveBeenCalled();
    await request(`http://127.0.0.1:${port}`).post('/body').send({ text: 'complete' }).expect(200, 'received');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('reports compressed input as unsupported', async () => {
    const app = createServerApp().use(jsonBody());
    app.post('/body', (_req, res) => res.send('received'));
    app.use(sendError);
    await request(app).post('/body').set('Content-Encoding', 'gzip').send({ text: 'value' }).expect(415);
  });
});
