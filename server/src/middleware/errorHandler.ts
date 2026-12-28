import { Request, Response, NextFunction } from 'express';
import { PostgresWriteUnavailableError } from '../services/database.service.js';
import { logger } from '../lib/logger.js';
import { InvalidPathError } from '../utils/paths.js';

export const errorHandler = (
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  if (err instanceof InvalidPathError) {
    res.status(400).json({ success: false, error: err.message });
    return;
  }

  if (err instanceof PostgresWriteUnavailableError) {
    res.status(503).json({ success: false, error: err.message });
    return;
  }

  logger.error('server', `Unhandled: ${process.env.NODE_ENV !== 'production' ? (err.stack || err.message) : err.message}`);
  res.status(500).json({
    success: false,
    error: err.message || 'Internal server error'
  });
};
