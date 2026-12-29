import { createServerApp } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { ancestryUpdateRouter } from '../../../server/src/routes/ancestry-update.routes.ts';
import { ancestryUpdateService } from '../../../server/src/services/ancestry-update.service.ts';

vi.mock('../../../server/src/db/postgres.service.ts', () => ({
  postgresService: {
    queryOne: vi.fn().mockResolvedValue({ display_name: 'Example Person' }),
    queryAll: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('../../../server/src/services/browser.service.ts', () => ({
  browserService: { verifyAndReconnect: vi.fn().mockResolvedValue(true) },
}));
vi.mock('../../../server/src/services/provider.service.ts', () => ({
  providerService: { ensureAuthenticated: vi.fn().mockResolvedValue({ authenticated: true }) },
}));

it('identifies the active tree and cancels its update through a separate request', async () => {
  const app = createServerApp().use('/api/ancestry-update', ancestryUpdateRouter);
  const statusPath = '/api/ancestry-update/status';
  const update = ancestryUpdateService.runAncestryUpdate('tree-1', 'root', 1);

  try {
    const { value: started } = await update.next();
    const response = await request(app).get(statusPath).expect(200);
    expect(response.body.data).toMatchObject({
      running: true,
      operationId: started.operationId,
      dbId: 'tree-1',
      progress: { dbId: 'tree-1', type: 'started' },
    });

    await request(app).post('/api/ancestry-update/tree-1/cancel').expect(200);
    expect((await update.next()).value).toMatchObject({ type: 'queue_built' });
    expect((await update.next()).value).toMatchObject({ type: 'cancelled' });
    expect((await update.next()).done).toBe(true);

    const idle = await request(app).get(statusPath).expect(200);
    expect(idle.body.data).toEqual({ running: false, operationId: null, progress: null });
  } finally {
    await update.return(undefined);
  }
});
