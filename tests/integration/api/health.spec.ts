import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../../../server/src/app.ts';

it('returns an ok status and an ISO timestamp from GET /api/health', async () => {
  const response = await request(createApp({ env: {} })).get('/api/health').expect(200);

  expect(response.body.status).toBe('ok');
  expect(new Date(response.body.timestamp).toISOString()).toBe(response.body.timestamp);
});
