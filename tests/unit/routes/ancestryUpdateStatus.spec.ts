import { createServerApp } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { ancestryUpdateRouter } from '../../../server/src/routes/ancestry-update.routes.ts';
import { ancestryUpdateService } from '../../../server/src/services/ancestry-update.service.ts';

const mocks = vi.hoisted(() => ({
  getAugmentation: vi.fn(),
  processPersonHints: vi.fn(),
  getCachedProviderDataForPerson: vi.fn(),
  refreshFromProvider: vi.fn(),
}));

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
vi.mock('../../../server/src/services/augmentation.service.ts', () => ({
  augmentationService: { getAugmentation: mocks.getAugmentation },
}));
vi.mock('../../../server/src/services/platform-linking.service.ts', () => ({
  parseAncestryUrl: () => ({ treeId: 'tree', ancestryPersonId: 'person' }),
}));
vi.mock('../../../server/src/services/ancestry-hints.service.ts', () => ({
  ancestryHintsService: { processPersonHints: mocks.processPersonHints },
}));
vi.mock('../../../server/src/services/multi-platform-comparison.service.ts', () => ({
  multiPlatformComparisonService: {
    getCachedProviderDataForPerson: mocks.getCachedProviderDataForPerson,
    refreshFromProvider: mocks.refreshFromProvider,
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAugmentation.mockResolvedValue({ platforms: [{ platform: 'ancestry', url: 'url' }] });
  mocks.processPersonHints.mockResolvedValue({ hintsProcessed: 0, hintsFound: 0, errors: [] });
  mocks.getCachedProviderDataForPerson.mockResolvedValue({ ancestry: null });
  mocks.refreshFromProvider.mockResolvedValue({});
});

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
    expect((await update.next()).value).toMatchObject({ type: 'cancelled' });
    expect((await update.next()).done).toBe(true);

    const idle = await request(app).get(statusPath).expect(200);
    expect(idle.body.data).toEqual({ running: false, operationId: null, progress: null });
  } finally {
    await update.return(undefined);
  }
});

it('aborts an in-flight refreshFromProvider call and emits cancelled on POST /:dbId/cancel', async () => {
  const app = createServerApp().use('/api/ancestry-update', ancestryUpdateRouter);
  let refreshStarted!: () => void;
  const refreshInFlight = new Promise<void>(resolve => { refreshStarted = resolve; });
  let capturedSignal: AbortSignal | undefined;

  mocks.refreshFromProvider.mockImplementation(
    (_dbId: string, _personId: string, _provider: string, signal?: AbortSignal) => {
      capturedSignal = signal;
      refreshStarted();
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('Aborted')), { once: true });
      });
    },
  );

  const ssePromise = request(app)
    .get('/api/ancestry-update/tree-1/events')
    .query({ rootPersonId: 'root', maxGenerations: '1' })
    .expect(200)
    .then(res => res);

  await refreshInFlight;
  expect(capturedSignal?.aborted).toBe(false);
  expect(ancestryUpdateService.isRunning()).toBe(true);

  await request(app).post('/api/ancestry-update/tree-1/cancel').expect(200);
  expect(capturedSignal?.aborted).toBe(true);

  const sseRes = await ssePromise;
  const events = sseRes.text
    .split('\n\n')
    .filter(chunk => chunk.startsWith('data: '))
    .map(chunk => JSON.parse(chunk.slice('data: '.length)));

  expect(events.at(-1)).toMatchObject({ type: 'cancelled' });
  expect(ancestryUpdateService.isRunning()).toBe(false);
});
