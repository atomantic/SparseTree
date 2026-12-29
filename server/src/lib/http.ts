import { createHash } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, STATUS_CODES, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { parse as parseQuery, type ParsedUrlQuery } from 'node:querystring';
import { pipeline } from 'node:stream/promises';

export type ParamsDictionary = Record<string, string>;

export interface Request<P = ParamsDictionary> extends IncomingMessage {
  method: string;
  url: string;
  originalUrl: string;
  baseUrl: string;
  readonly path: string;
  readonly query: ParsedUrlQuery;
  params: P;
  body: any;
}

export interface Response extends ServerResponse {
  req: Request;
  status(code: number): this;
  type(mediaType: string): this;
  vary(field: string): this;
  json(body?: unknown): this;
  send(body: string | Buffer): this;
  sendStatus(code: number): this;
  sendFile(file: string): Promise<void>;
  redirect(location: string): void;
}

export type NextFunction = (error?: unknown) => void;
export type RequestHandler<P = ParamsDictionary> = (req: Request<P>, res: Response, next: NextFunction) => unknown;
export type ErrorRequestHandler = (error: Error, req: Request, res: Response, next: NextFunction) => unknown;
type Handler = RequestHandler | ErrorRequestHandler;
type RouteMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface RouteMethods {
  use(...handlers: RequestHandler[]): this;
  use(pattern: string, ...handlers: RequestHandler[]): this;
  use(...handlers: Handler[]): this;
  use(pattern: string, ...handlers: Handler[]): this;
  get<P extends ParamsDictionary>(pattern: string, ...handlers: RequestHandler<P>[]): this;
  post<P extends ParamsDictionary>(pattern: string, ...handlers: RequestHandler<P>[]): this;
  put<P extends ParamsDictionary>(pattern: string, ...handlers: RequestHandler<P>[]): this;
  patch<P extends ParamsDictionary>(pattern: string, ...handlers: RequestHandler<P>[]): this;
  delete<P extends ParamsDictionary>(pattern: string, ...handlers: RequestHandler<P>[]): this;
}

export interface Router extends RequestHandler, RouteMethods {}

export interface ServerApp extends RouteMethods {
  (req: IncomingMessage, res: ServerResponse): void;
  listen: Server['listen'];
}

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });
const toError = (error: unknown): Error => error instanceof Error ? error : new Error(String(error ?? 'Request failed'));

function splitTarget(url: string): { path: string; query: string } {
  const separator = url.indexOf('?');
  if (separator === -1) return { path: url || '/', query: '' };
  return { path: url.slice(0, separator) || '/', query: url.slice(separator + 1) };
}

const decode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    throw httpError(400, `Failed to decode param '${value}'`);
  }
};

function compileRoute(pattern: string, mount: boolean) {
  const names: string[] = [];
  const parts = pattern.replace(/\/$/, '').split('/').slice(1);
  const source = parts.map(part => {
    if (part === '{*splat}') {
      names.push('splat');
      return '(?:/(.*))?';
    }
    if (part.startsWith(':')) {
      names.push(part.slice(1));
      return '/([^/]+)';
    }
    return '/' + part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return { names, matchPath: new RegExp(mount ? `^${source}(?=/|$)` : `^${source}/?$`, 'i') };
}

export function createRouter(): Router {
  const layers: Array<ReturnType<typeof compileRoute> & { method: RouteMethod | null; handler: Handler }> = [];

  function use(this: Router, pattern: string | Handler, ...handlers: Handler[]) {
    const route = compileRoute(typeof pattern === 'string' ? pattern : '/', true);
    for (const handler of typeof pattern === 'string' ? handlers : [pattern, ...handlers]) {
      layers.push({ ...route, method: null, handler });
    }
    return this;
  }

  const route = (method: RouteMethod) => function <P extends ParamsDictionary>(
    this: Router, pattern: string, ...handlers: RequestHandler<P>[]
  ) {
    const compiled = compileRoute(pattern, false);
    for (const handler of handlers) {
      layers.push({ ...compiled, method, handler: handler as RequestHandler });
    }
    return this;
  };

  const router = (req: Request, res: Response, done: NextFunction) => {
    const { url, baseUrl, params } = req;
    const { path } = splitTarget(url);
    let cursor = 0;

    const next = (error?: unknown): void => {
      req.url = url;
      req.baseUrl = baseUrl;
      req.params = params;
      while (cursor < layers.length) {
        const layer = layers[cursor++];
        if (layer.method && layer.method !== req.method && !(req.method === 'HEAD' && layer.method === 'GET')) continue;
        if ((layer.handler.length === 4) !== (error != null)) continue;
        const match = layer.matchPath.exec(path);
        if (!match) continue;

        let advanced = false;
        const advance: NextFunction = reason => {
          if (advanced) return;
          advanced = true;
          next(reason);
        };
        try {
          req.params = Object.fromEntries(layer.names.flatMap((name, index) => {
            const value = match[index + 1];
            return value === undefined ? [] : [[name, decode(value)]];
          }));
          if (!layer.method && match[0]) {
            req.baseUrl = baseUrl + match[0];
            const rest = url.slice(match[0].length);
            req.url = rest.startsWith('/') ? rest : '/' + rest;
          }
          const result = error == null
            ? (layer.handler as RequestHandler)(req, res, advance)
            : (layer.handler as ErrorRequestHandler)(toError(error), req, res, advance);
          void Promise.resolve(result).catch(reason => advance(toError(reason)));
        } catch (reason) {
          advance(toError(reason));
        }
        return;
      }
      done(error);
    };

    next();
  };

  return Object.assign(router, {
    use, get: route('GET'), post: route('POST'), put: route('PUT'), patch: route('PATCH'), delete: route('DELETE'),
  });
}

const UTF8 = '; charset=utf-8';
const HTML = 'text/html' + UTF8;
const JSON_TYPE = 'application/json';

const mimeTypes: Record<string, string> = {
  '.avif': 'image/avif',
  '.css': 'text/css' + UTF8,
  '.gif': 'image/gif',
  '.html': HTML,
  '.ico': 'image/vnd.microsoft.icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript' + UTF8,
  '.json': JSON_TYPE + UTF8,
  '.map': JSON_TYPE + UTF8,
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain' + UTF8,
  '.webmanifest': 'application/manifest+json' + UTF8,
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function fresh(res: Response): boolean {
  const { method, headers } = res.req;
  if (method !== 'GET' && method !== 'HEAD') return false;
  if ((res.statusCode < 200 || res.statusCode >= 300) && res.statusCode !== 304) return false;
  if (/(^|,)\s*no-cache\s*(,|$)/i.test(headers['cache-control'] ?? '')) return false;

  const tags = headers['if-none-match'];
  const since = headers['if-modified-since'];
  if (tags) {
    const etag = res.getHeader('ETag');
    const weak = (tag: string) => tag.replace(/^W\//, '');
    return tags === '*' || (typeof etag === 'string' && tags.split(',').some(tag => weak(tag.trim()) === weak(etag)));
  }
  const modified = res.getHeader('Last-Modified');
  return typeof modified === 'string' && since !== undefined && Date.parse(modified) <= Date.parse(since);
}

function endWithoutBody(res: Response): Response {
  res.removeHeader('Content-Type');
  res.removeHeader('Content-Length');
  res.removeHeader('Transfer-Encoding');
  return res.end();
}

async function sendFile(res: Response, file: string, info: Stats): Promise<void> {
  if (!info.isFile()) throw httpError(404, 'Not found');
  if (res.writableEnded || res.destroyed) return;

  if (!res.hasHeader('Content-Type')) {
    res.setHeader('Content-Type', mimeTypes[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  }
  res.setHeader('Cache-Control', 'public, max-age=0');
  res.setHeader('ETag', `W/"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`);
  res.setHeader('Last-Modified', info.mtime.toUTCString());
  if (fresh(res)) {
    res.status(304);
    endWithoutBody(res);
    return;
  }
  res.setHeader('Content-Length', info.size);
  if (res.req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(createReadStream(file), res).catch(error => {
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
  });
}

const responseMethods = {
  status(this: Response, code: number) {
    this.statusCode = code;
    return this;
  },
  type(this: Response, mediaType: string) {
    const needsCharset = mediaType.startsWith('text/') && !/;\s*charset=/i.test(mediaType);
    return this.setHeader('Content-Type', needsCharset ? mediaType + UTF8 : mediaType);
  },
  vary(this: Response, field: string) {
    const fields = String(this.getHeader('Vary') ?? '').split(',').map(value => value.trim()).filter(Boolean);
    if (fields.includes('*')) return this;
    if (field === '*') return this.setHeader('Vary', '*');
    if (fields.some(value => value.toLowerCase() === field.toLowerCase())) return this;
    return this.setHeader('Vary', [...fields, field].join(', '));
  },
  json(this: Response, body?: unknown) {
    if (!this.hasHeader('Content-Type')) this.setHeader('Content-Type', JSON_TYPE + UTF8);
    return this.send(JSON.stringify(body) ?? '');
  },
  send(this: Response, body: string | Buffer) {
    const size = Buffer.byteLength(body);
    if (!this.hasHeader('Content-Type')) {
      this.setHeader('Content-Type', typeof body === 'string' ? HTML : 'application/octet-stream');
    } else if (typeof body === 'string') {
      const mediaType = String(this.getHeader('Content-Type'));
      this.setHeader('Content-Type', /;\s*charset=/i.test(mediaType)
        ? mediaType.replace(/;\s*charset=("[^"]*"|[^;]*)/i, UTF8)
        : mediaType + UTF8);
    }
    if (!this.hasHeader('ETag')) {
      const hash = createHash('sha1').update(body).digest('base64').slice(0, 27);
      this.setHeader('ETag', `W/"${size.toString(16)}-${hash}"`);
    }
    if (fresh(this)) this.status(304);
    if (this.statusCode === 204 || this.statusCode === 304) return endWithoutBody(this);
    if (this.statusCode === 205) {
      this.setHeader('Content-Length', 0);
      this.removeHeader('Transfer-Encoding');
      return this.end();
    }
    this.setHeader('Content-Length', size);
    return this.end(this.req.method === 'HEAD' ? undefined : body);
  },
  sendStatus(this: Response, code: number) {
    return this.status(code).type('text/plain').send(STATUS_CODES[code] ?? String(code));
  },
  async sendFile(this: Response, file: string) {
    try {
      await sendFile(this, file, await stat(file));
    } catch (error) {
      if (isMissingFile(error)) throw httpError(404, 'Not found');
      throw error;
    }
  },
  redirect(this: Response, location: string) {
    this.setHeader('Location', encodeURI(location));
    this.status(302).type('text/plain').send(`Found. Redirecting to ${location}`);
  },
};

export function createServerApp(): ServerApp {
  const router = createRouter();
  const listener = (rawReq: IncomingMessage, rawRes: ServerResponse) => {
    const req = rawReq as Request;
    const res = Object.assign(rawRes, responseMethods) as Response;
    req.url ||= '/';
    req.method ||= 'GET';
    req.originalUrl = req.url;
    req.baseUrl = '';
    req.params = {};
    Object.defineProperties(req, {
      path: { get: () => splitTarget(req.url).path },
      query: { get: () => parseQuery(splitTarget(req.url).query) },
    });

    router(req, res, error => {
      if (res.writableEnded || res.destroyed) return;
      if (res.headersSent) {
        if (error) res.destroy();
        return;
      }
      const requestStatus = (error as { status?: unknown } | undefined)?.status;
      const status = typeof requestStatus === 'number' && Number.isInteger(requestStatus) && requestStatus >= 400 && requestStatus <= 599
        ? requestStatus
        : error ? 500 : 404;
      res.status(status).type('text/plain').send(error
        ? STATUS_CODES[status] ?? 'Error'
        : `Cannot ${req.method} ${splitTarget(req.originalUrl).path}`);
    });
  };
  const listen: Server['listen'] = (...options: unknown[]) => {
    const server = createServer(listener);
    return Reflect.apply(server.listen, server, options) as Server;
  };
  return Object.assign(listener, router, { listen });
}

const DEFAULT_BODY_LIMIT = 100 * 1024;

function parseBody(
  mediaType: string,
  parse: (text: string) => unknown,
  { limit = DEFAULT_BODY_LIMIT }: { limit?: number },
): RequestHandler {
  return async (req, res, next) => {
    const contentType = req.headers['content-type'];
    if (req.body !== undefined || contentType?.split(';', 1)[0].trim().toLowerCase() !== mediaType ||
      (req.headers['content-length'] === undefined && req.headers['transfer-encoding'] === undefined)) {
      return next();
    }

    const encoding = req.headers['content-encoding']?.trim().toLowerCase();
    if (encoding && encoding !== 'identity') throw httpError(415, `unsupported content encoding "${encoding}"`);
    const charset = /;\s*charset\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
    const label = (charset?.[1] ?? charset?.[2] ?? 'utf-8').toLowerCase();
    if (!['utf-8', 'utf-16le', 'utf-16be', 'utf-16'].includes(label)) throw httpError(415, `unsupported charset "${label.toUpperCase()}"`);
    const decoder = new TextDecoder(label);

    const tooLarge = () => {
      res.setHeader('Connection', 'close');
      return httpError(413, 'request entity too large');
    };
    if (Number(req.headers['content-length']) > limit) throw tooLarge();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      // Leave the socket open after leaving the iterator so a 413 can reach the client.
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) throw tooLarge();
        chunks.push(chunk);
      }
    } catch (error) {
      if (req.aborted || res.destroyed) return;
      throw error;
    }

    const text = decoder.decode(Buffer.concat(chunks, size));
    try {
      req.body = parse(text);
    } catch (error) {
      throw httpError(400, toError(error).message);
    }
    next();
  };
}

export const jsonBody = (options: { limit?: number } = {}): RequestHandler => parseBody(JSON_TYPE, text => {
  if (text.length === 0) return {};
  const value: unknown = JSON.parse(text);
  if (value === null || typeof value !== 'object') throw new SyntaxError('JSON body must be an object or array');
  return value;
}, options);

export const formBody = (options: { limit?: number } = {}): RequestHandler =>
  parseBody('application/x-www-form-urlencoded', parseQuery, options);

function isMissingFile(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

const isInside = (root: string, target: string): boolean => {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

export function staticFiles(root: string): RequestHandler {
  const directory = path.resolve(root);
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const decoded = decode(req.path);
    if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\') ||
      decoded.split('/').some(part => part.startsWith('.'))) {
      return next();
    }
    const filename = path.resolve(directory, '.' + decoded, ...(decoded.endsWith('/') ? ['index.html'] : []));
    if (!isInside(directory, filename)) return next();

    let resolved: string;
    let info;
    try {
      resolved = await realpath(filename);
      if (!isInside(await realpath(directory), resolved)) return next();
      info = await stat(resolved);
    } catch (error) {
      if (isMissingFile(error)) return next();
      throw error;
    }
    if (!info.isFile()) return next();
    await sendFile(res, resolved, info);
  };
}
