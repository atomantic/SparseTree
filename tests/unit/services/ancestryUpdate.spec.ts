import { beforeEach, expect, it, vi } from 'vitest';
import { ancestryUpdateService } from '../../../server/src/services/ancestry-update.service.ts';

const mocks = vi.hoisted(() => ({
  getAugmentation: vi.fn(),
  ensureAuthenticated: vi.fn(),
  processPersonHints: vi.fn(),
  getCachedProviderDataForPerson: vi.fn(),
  refreshFromProvider: vi.fn(),
}));

vi.mock('../../../server/src/db/postgres.service.ts', () => ({
  postgresService: {
    queryOne: async (_sql: string, { personId }: { personId: string }) => ({ display_name: personId }),
    queryAll: async (_sql: string, { personId }: { personId: string }) =>
      personId === 'root' ? [{ parent_id: 'parent' }, { parent_id: 'other-parent' }] : [],
  },
}));
vi.mock('../../../server/src/services/augmentation.service.ts', () => ({
  augmentationService: { getAugmentation: mocks.getAugmentation },
}));
vi.mock('../../../server/src/services/platform-linking.service.ts', () => ({
  parseAncestryUrl: () => ({ treeId: 'tree', ancestryPersonId: 'person' }),
}));
vi.mock('../../../server/src/services/browser.service.ts', () => ({
  browserService: { verifyAndReconnect: async () => true },
}));
vi.mock('../../../server/src/services/provider.service.ts', () => ({
  providerService: { ensureAuthenticated: mocks.ensureAuthenticated },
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
  vi.resetAllMocks();
  mocks.getAugmentation.mockResolvedValue({ platforms: [{ platform: 'ancestry', url: 'url' }] });
  mocks.ensureAuthenticated.mockResolvedValue({ authenticated: true });
  mocks.processPersonHints.mockResolvedValue({ hintsProcessed: 0, hintsFound: 0, errors: [] });
  mocks.getCachedProviderDataForPerson.mockResolvedValue({ ancestry: null });
  mocks.refreshFromProvider.mockResolvedValue({});
});

async function runUpdate(testMode = false, signal?: AbortSignal) {
  const events = [];
  for await (const event of ancestryUpdateService.runAncestryUpdate('tree', 'root', 'full', testMode, signal)) {
    events.push(structuredClone(event));
  }
  return events;
}

it('reports both failed steps with their reasons and keeps processing later people', async () => {
  mocks.processPersonHints.mockResolvedValueOnce({
    hintsProcessed: 1, hintsFound: 2, errors: ['Ancestry did not confirm the save'],
  });
  mocks.refreshFromProvider.mockRejectedValueOnce(new Error('Ancestry profile request failed (HTTP 503)'));

  const events = await runUpdate();
  expect(events.filter(event => event.type === 'step_complete' && event.logEntry?.level === 'error')).toMatchObject([
    {
      currentStep: 'processHints',
      stats: { errors: 1, hintsProcessed: 1 },
      logEntry: { message: 'root: Failed to process hints: Ancestry did not confirm the save' },
    },
    {
      currentStep: 'downloadData',
      stats: { errors: 2 },
      logEntry: { message: 'root: Failed to download data: Ancestry profile request failed (HTTP 503)' },
    },
  ]);
  expect(events.at(-1)).toMatchObject({
    type: 'completed',
    message: 'Completed: 3 persons, 1 hints processed, 2 errors',
    stats: { dataDownloaded: 2, errors: 2 },
    logEntry: { level: 'error' },
  });
  expect(mocks.processPersonHints).toHaveBeenCalledTimes(3);
});

it('stops after the first failed session check during the run', async () => {
  mocks.ensureAuthenticated
    .mockResolvedValueOnce({ authenticated: true })
    .mockResolvedValueOnce({ authenticated: true })
    .mockResolvedValueOnce({ authenticated: false, error: 'Login failed' });

  const events = await runUpdate();
  expect(mocks.ensureAuthenticated).toHaveBeenCalledTimes(3);
  expect(mocks.processPersonHints).toHaveBeenCalledExactlyOnceWith('root', expect.any(AbortSignal), { sessionChecked: true });
  expect(mocks.refreshFromProvider).toHaveBeenCalledTimes(1);
  expect(events.at(-1)).toMatchObject({
    type: 'error',
    processedCount: 1,
    queueSize: 3,
    message: 'Signed out of Ancestry after 1 of 3 people. Log in, then start again.',
    logEntry: { level: 'error', message: expect.stringContaining('Login failed') },
  });
});

it('skips session checks in test mode and provider work for unlinked people', async () => {
  mocks.getAugmentation.mockResolvedValueOnce(null);
  const normalEvents = await runUpdate();
  expect(mocks.ensureAuthenticated).toHaveBeenCalledTimes(3); // preflight and two linked people
  expect(normalEvents.at(-1)).toMatchObject({
    type: 'completed',
    stats: { dataDownloaded: 2, skipped: 1, errors: 0 },
    logEntry: { level: 'success' },
  });

  vi.clearAllMocks();
  const dryRunEvents = await runUpdate(true);
  expect(mocks.ensureAuthenticated).not.toHaveBeenCalled();
  expect(mocks.processPersonHints).not.toHaveBeenCalled();
  expect(mocks.refreshFromProvider).not.toHaveBeenCalled();
  expect(dryRunEvents.at(-1)).toMatchObject({ type: 'completed', stats: { errors: 0 } });
});

it('passes a combined cancellation signal to each Ancestry refresh', async () => {
  const controller = new AbortController();

  const events = await runUpdate(false, controller.signal);

  expect(mocks.refreshFromProvider).toHaveBeenNthCalledWith(1, 'tree', 'root', 'ancestry', expect.any(AbortSignal));
  const passedSignal = mocks.refreshFromProvider.mock.calls[0][3] as AbortSignal;
  expect(passedSignal.aborted).toBe(false);
  controller.abort();
  expect(passedSignal.aborted).toBe(true);
  expect(mocks.refreshFromProvider).toHaveBeenCalledTimes(3);
  expect(events.at(-1)).toMatchObject({ type: 'completed', stats: { dataDownloaded: 3, errors: 0 } });
});

it('aborts an in-flight refreshFromProvider immediately when requestCancel is called', async () => {
  let capturedSignal: AbortSignal | undefined;
  mocks.refreshFromProvider.mockImplementationOnce(
    (_dbId: string, _personId: string, _provider: string, signal?: AbortSignal) => {
      capturedSignal = signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('Aborted')), { once: true });
        ancestryUpdateService.requestCancel();
      });
    },
  );

  const events = await runUpdate();
  expect(capturedSignal?.aborted).toBe(true);
  expect(events.at(-1)).toMatchObject({ type: 'cancelled', processedCount: 0 });
  expect(ancestryUpdateService.isRunning()).toBe(false);
});

it('aborts processPersonHints on requestCancel and skips downloadData', async () => {
  let capturedSignal: AbortSignal | undefined;
  mocks.processPersonHints.mockImplementationOnce(
    (_personId: string, signal?: AbortSignal) => {
      capturedSignal = signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('Aborted')), { once: true });
        ancestryUpdateService.requestCancel();
      });
    },
  );

  const events = await runUpdate();
  expect(capturedSignal?.aborted).toBe(true);
  expect(mocks.refreshFromProvider).not.toHaveBeenCalled();
  expect(events.at(-1)).toMatchObject({ type: 'cancelled', processedCount: 0 });
  expect(ancestryUpdateService.isRunning()).toBe(false);
});

it('aborts cleanly and clears isRunning when the external SSE signal aborts', async () => {
  const controller = new AbortController();
  mocks.refreshFromProvider.mockImplementationOnce(
    (_dbId: string, _personId: string, _provider: string, signal?: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('Aborted')), { once: true });
        controller.abort();
      }),
  );

  await expect(runUpdate(false, controller.signal)).rejects.toThrow();
  expect(ancestryUpdateService.isRunning()).toBe(false);
});
