/**
 * Request timeout middleware.
 *
 * Writes a 504 through the original `res.end` when a request exceeds its
 * limit, then ignores later handler writes so they cannot raise
 * ERR_HTTP_HEADERS_SENT. SSE and WebSocket requests are not timed out.
 */

import type { NextFunction, Request, RequestHandler, Response } from '../lib/http.ts';
import { logger } from '../lib/logger.ts';

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const LONG_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

/** Browser-automation mounts that need longer than the default API limit. */
export const ROUTER_TIMEOUT_MS: Readonly<Record<string, number>> = {
  '/api/sync': LONG_REQUEST_TIMEOUT_MS,
  '/api/browser': LONG_REQUEST_TIMEOUT_MS,
  '/api/augment': LONG_REQUEST_TIMEOUT_MS,
  '/api/scrape-providers': LONG_REQUEST_TIMEOUT_MS,
  '/api/ancestry-hints': LONG_REQUEST_TIMEOUT_MS,
  '/api/ancestry-update': LONG_REQUEST_TIMEOUT_MS,
  '/api/ai-discovery': LONG_REQUEST_TIMEOUT_MS,
};

const LONG_TIMEOUT_MOUNTS = Object.keys(ROUTER_TIMEOUT_MS).sort((a, b) => b.length - a.length);

export const resolveRouterTimeout = (requestPath: string): number => {
  const pathOnly = requestPath.split('?')[0] || '/';
  const mount = LONG_TIMEOUT_MOUNTS.find((prefix) => (
    pathOnly === prefix || pathOnly.startsWith(`${prefix}/`)
  ));
  return mount ? ROUTER_TIMEOUT_MS[mount] : DEFAULT_REQUEST_TIMEOUT_MS;
};

const timeoutPayload = (req: Request) => JSON.stringify({
  success: false,
  error: 'Request timeout - operation took too long',
  timeout: true,
  path: req.path,
  method: req.method,
});

export const requestTimeout = (ms = DEFAULT_REQUEST_TIMEOUT_MS): RequestHandler => (
  (req: Request, res: Response, next: NextFunction) => {
    if (req.headers.accept === 'text/event-stream' || req.headers.upgrade === 'websocket') {
      next();
      return;
    }

    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;
    const originalWrite = res.write.bind(res) as (...args: unknown[]) => boolean;
    const originalJson = res.json.bind(res) as (body?: unknown) => Response;
    const originalSend = res.send.bind(res) as (...args: unknown[]) => Response;
    const originalSetHeader = res.setHeader.bind(res) as (...args: unknown[]) => Response;
    const originalAppendHeader = typeof res.appendHeader === 'function'
      ? res.appendHeader.bind(res) as (...args: unknown[]) => Response
      : undefined;
    const originalWriteHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
    const originalRemoveHeader = res.removeHeader.bind(res) as (name: string) => void;

    res.setHeader = function setHeader(this: Response, ...args: unknown[]) {
      if (timedOut) return this;
      return originalSetHeader(...args);
    } as typeof res.setHeader;

    if (originalAppendHeader) {
      res.appendHeader = function appendHeader(this: Response, ...args: unknown[]) {
        if (timedOut) return this;
        return originalAppendHeader(...args);
      } as typeof res.appendHeader;
    }

    res.removeHeader = function removeHeader(this: Response, name: string) {
      if (!timedOut) originalRemoveHeader(name);
    } as typeof res.removeHeader;

    res.writeHead = function writeHead(this: Response, ...args: unknown[]) {
      if (timedOut) return this;
      return originalWriteHead(...args);
    } as typeof res.writeHead;

    res.write = function write(this: Response, ...args: unknown[]) {
      if (timedOut) return true;
      return originalWrite(...args);
    } as typeof res.write;

    res.json = function json(this: Response, body?: unknown) {
      if (timedOut) return this;
      return originalJson(body);
    } as typeof res.json;

    res.send = function send(this: Response, ...args: unknown[]) {
      if (timedOut) return this;
      return originalSend(...args);
    } as typeof res.send;

    res.end = function end(this: Response, ...args: unknown[]) {
      if (timer) clearTimeout(timer);
      if (timedOut) {
        const done = args[args.length - 1];
        if (typeof done === 'function') done();
        return this;
      }
      return originalEnd(...args);
    } as typeof res.end;

    timer = setTimeout(() => {
      if (timedOut || res.headersSent || res.writableEnded || res.destroyed) return;
      logger.warn('http', `Request timeout: ${req.method} ${req.path}`);
      const body = timeoutPayload(req);
      res.status(504);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', Buffer.byteLength(body));
      originalEnd(body);
      // Swallow only writes that arrive after the 504 is on the wire.
      timedOut = true;
    }, ms);

    res.on('finish', () => {
      timedOut = true;
      if (timer) clearTimeout(timer);
    });
    res.on('close', () => {
      if (timer) clearTimeout(timer);
    });

    next();
  }
);
