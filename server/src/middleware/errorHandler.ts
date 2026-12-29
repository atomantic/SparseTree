import type { Request, Response, NextFunction } from '../lib/http.ts';
import { PostgresWriteUnavailableError } from '../services/database.service.ts';
import { logger } from '../lib/logger.ts';
import { InvalidPathError } from '../utils/paths.ts';

export const errorHandler = (
  err: Error,
  _req: Request,
  res: Response,
  next: NextFunction
) => {
  if (res.headersSent) return next(err);

  if (err instanceof InvalidPathError) {
    res.status(400).json({ success: false, error: err.message });
    return;
  }

  if (err instanceof PostgresWriteUnavailableError) {
    res.status(503).json({ success: false, error: err.message });
    return;
  }

  const status = (err as Error & { status?: unknown }).status;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 499) {
    logger.warn('server', `Request error (${status}): ${err.message}`);
    res.status(status).json({ success: false, error: err.message || 'Bad request' });
    return;
  }

  logger.error('server', `Unhandled: ${process.env.NODE_ENV !== 'production' ? (err.stack || err.message) : err.message}`);
  res.status(500).json({
    success: false,
    error: err.message || 'Internal server error'
  });
};
