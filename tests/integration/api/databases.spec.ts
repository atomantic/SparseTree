import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createDatabaseRoutes } from '../../../server/src/routes/database.routes.ts';

const createRoot = vi.fn();
const app = createApp({ env: {}, routers: { databases: createDatabaseRoutes({ createRoot } as never) } });

afterEach(() => vi.resetAllMocks());

describe('POST /api/databases', () => {
  it('rejects a missing personId before creating a root', async () => {
    const response = await request(app).post('/api/databases').send({}).expect(400);

    expect(response.body).toEqual({ success: false, error: 'personId is required' });
    expect(createRoot).not.toHaveBeenCalled();
  });
});
