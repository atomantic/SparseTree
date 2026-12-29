import type { RequestHandler } from '../lib/http.ts';

export const apiNotFound: RequestHandler = (_req, res) => {
  res.status(404).json({
    success: false,
    error: 'API route not found'
  });
};
