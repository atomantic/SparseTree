import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from '../lib/http.ts';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const DEFAULT_ORIGIN = 'http://localhost:6373';
/** URL.hostname keeps the brackets around IPv6 literals. */
const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'];
const LOOPBACK_HOST_HEADER = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

export const resolveAccessConfig = (env: NodeJS.ProcessEnv = process.env) => {
  const host = env.HOST || 'localhost';
  const external = !LOOPBACK_HOSTS.has(host);
  const token = env.SPARSETREE_API_TOKEN;
  if (token !== undefined && !/^[\x21-\x7e]+$/.test(token)) {
    throw new Error('SPARSETREE_API_TOKEN must be a non-empty token without whitespace');
  }
  if (external && !token) {
    throw new Error('Non-loopback HOST requires SPARSETREE_API_TOKEN');
  }

  const origins = (env.CORS_ORIGIN || DEFAULT_ORIGIN).split(',').map(value => {
    const origin = value.trim();
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
      throw new Error('CORS_ORIGIN must contain only exact HTTP(S) origins');
    }
    return origin;
  });
  return { host, token, origins };
};

/** Fixed-length hashes compare credentials without revealing token lengths. */
export const createBearerCheck = (token: string | undefined) => {
  const expected = token ? createHash('sha256').update(token).digest() : null;
  return (authorization: string | undefined): 401 | 403 | null => {
    if (!expected) return null;
    const match = /^Bearer ([\x21-\x7e]+)$/i.exec(authorization || '');
    if (!match) return 401;
    const supplied = createHash('sha256').update(match[1]).digest();
    return timingSafeEqual(expected, supplied) ? null : 403;
  };
};

export const createAccessBoundary = (token: string | undefined): RequestHandler => {
  const check = createBearerCheck(token);
  return (req, res, next) => {
    const status = check(req.headers.authorization);
    if (status) {
      res.status(status).json({ success: false, error: status === 401
        ? 'Bearer authentication required' : 'Invalid bearer credentials' });
      return;
    }
    next();
  };
};

const CORS_METHODS = 'GET,HEAD,PUT,PATCH,POST,DELETE';

/** Small CORS boundary with the same fixed-origin and preflight behavior as cors. */
export const createCorsBoundary = (origins: string[]): RequestHandler => {
  const allowed = new Set(origins);
  return (req, res, next) => {
    res.vary('Origin');
    if (req.headers.origin && allowed.has(req.headers.origin)) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    }

    if (req.method !== 'OPTIONS') {
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Methods', CORS_METHODS);
    const requestedHeaders = req.headers['access-control-request-headers'];
    if (requestedHeaders) {
      res.vary('Access-Control-Request-Headers');
      res.setHeader('Access-Control-Allow-Headers', requestedHeaders);
    }
    res.status(204).end();
  };
};

/**
 * Token-free mode trusts whoever reaches the API, so keep other websites out:
 * a foreign Host means DNS rebinding, and a foreign Origin or cross-site fetch
 * means another page is driving the browser. Clients that send neither browser
 * header (curl, scripts, local agents) pass. With a token this does nothing:
 * browsers never attach the credential themselves and proxies may rename hosts.
 */
export const createRequestOriginCheck = ({ token, origins }: {
  token: string | undefined;
  origins: string[];
}): RequestHandler => {
  const allowed = new Set(origins.flatMap(origin => {
    const url = new URL(origin);
    if (!LOOPBACK_NAMES.includes(url.hostname)) return [origin];
    return LOOPBACK_NAMES.map(name => `${url.protocol}//${name}${url.port && `:${url.port}`}`);
  }));

  const isAllowedOrigin = (origin: string, host: string, fetchSite: unknown) => {
    if (allowed.has(origin)) return true;
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || !['http:', 'https:'].includes(url.protocol)) return false;
    // A loopback UI behind a proxy on another port (vite preview, or the next
    // free dev port) is same-origin to the browser, which pages cannot forge.
    if (fetchSite === 'same-origin' && LOOPBACK_NAMES.includes(url.hostname)) return true;
    return url.host === host.toLowerCase();
  };

  return (req, res, next) => {
    if (token) return next();
    const { host = '', origin } = req.headers;
    const fetchSite = req.headers['sec-fetch-site'];
    // The router matches paths case-insensitively, so /API must be checked too.
    const allowedRequest = LOOPBACK_HOST_HEADER.test(host) && (
      !/^\/api(\/|$)/i.test(req.path) || (origin === undefined
        ? fetchSite !== 'cross-site'
        : isAllowedOrigin(origin, host, fetchSite))
    );
    if (!allowedRequest) {
      res.status(403).json({ success: false, error: 'Request from another website rejected' });
      return;
    }
    next();
  };
};
