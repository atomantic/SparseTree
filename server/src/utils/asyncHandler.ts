import type { Request, Response, NextFunction, RequestHandler, ParamsDictionary } from '../lib/http.ts';

/**
 * Wraps an async route handler so that rejected promises
 * are forwarded to the error middleware via next(err).
 * Generic over route params so handlers can declare `Request<{ id: string }>`.
 */
export function asyncHandler<P = ParamsDictionary>(
  fn: (req: Request<P>, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler<P> {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
