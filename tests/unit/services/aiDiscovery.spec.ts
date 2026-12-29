import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { runner, providers } = vi.hoisted(() => ({
  runner: { run: vi.fn() },
  providers: { getActive: vi.fn() },
}));

vi.mock('../../../server/src/services/database.service.js', () => ({
  databaseService: { getDatabase: vi.fn(), isPostgresEnabled: vi.fn() },
}));
vi.mock('../../../server/src/services/favorites.service.js', () => ({
  favoritesService: { getFavoritesInDatabase: vi.fn() },
  PRESET_TAGS: ['historical'],
}));
vi.mock('../../../server/src/services/id-mapping.service.js', () => ({
  idMappingService: { getExternalId: vi.fn() },
}));
vi.mock('../../../server/src/db/postgres.service.js', () => ({ postgresService: {} }));
vi.mock('../../../server/src/services/ai-providers.service.js', () => ({ aiProvidersService: providers }));
vi.mock('../../../server/src/services/ai-runner.service.js', () => ({ aiRunner: runner }));
vi.mock('../../../server/src/lib/logger.js', () => ({
  logger: { start: vi.fn(), done: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { databaseService } from '../../../server/src/services/database.service.js';
import { favoritesService } from '../../../server/src/services/favorites.service.js';
import {
  aiDiscoveryService,
  DiscoveryInputError,
  DiscoveryRunConflictError,
  FULL_DISCOVERY_LIMITS,
  normalizeFullDiscoveryOptions,
} from '../../../server/src/services/ai-discovery.service.js';
import { aiDiscoveryRouter } from '../../../server/src/routes/ai-discovery.routes.js';

const db = {
  'PERSON-001': { name: 'Ada Example', lifespan: '1800-1870' },
  'PERSON-002': { name: 'Bea Example', lifespan: '1820-1890' },
  'PERSON-003': { name: 'Cy Example', lifespan: '1840-1910' },
};

const completedProviderRun = () => {
  runner.run.mockImplementation(() => ({
    done: Promise.resolve({ output: '[]', metadata: { success: true } }),
  }));
};

describe('full AI discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runner.run.mockReset();
    providers.getActive.mockReset().mockResolvedValue({
      id: 'test-provider',
      name: 'Test provider',
      type: 'api',
      enabled: true,
      defaultModel: 'test-model',
    });
    completedProviderRun();
    vi.mocked(databaseService.getDatabase).mockResolvedValue(db as never);
    vi.mocked(databaseService.isPostgresEnabled).mockResolvedValue(false);
    vi.mocked(favoritesService.getFavoritesInDatabase).mockResolvedValue([]);
  });

  afterEach(async () => {
    for (const dbId of ['batch-test', 'invalid-test', 'failure-test', 'cancel-test', 'rejection-test', 'cli-test', 'eviction-active-test']) {
      aiDiscoveryService.cancelDiscovery(dbId);
    }
  });

  it('uses safe defaults and rejects non-positive, fractional, non-numeric, and over-limit inputs', () => {
    expect(normalizeFullDiscoveryOptions()).toEqual({
      batchSize: FULL_DISCOVERY_LIMITS.defaultBatchSize,
      maxPersons: FULL_DISCOVERY_LIMITS.defaultMaxPersons,
    });

    for (const options of [
      { batchSize: 0 },
      { batchSize: -1 },
      { batchSize: 1.5 },
      { batchSize: '50' as unknown as number },
      { batchSize: FULL_DISCOVERY_LIMITS.maxBatchSize + 1 },
      { maxPersons: 0 },
      { maxPersons: -1 },
      { maxPersons: 1.5 },
      { maxPersons: '500' as unknown as number },
      { maxPersons: FULL_DISCOVERY_LIMITS.maxPersons + 1 },
    ]) {
      expect(() => normalizeFullDiscoveryOptions(options)).toThrow(DiscoveryInputError);
    }
  });

  it('does not create a provider run when programmatic callers pass invalid options', async () => {
    await expect(aiDiscoveryService.startDiscovery('invalid-test', { batchSize: 0 })).rejects.toThrow(DiscoveryInputError);
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('executes the expected number of bounded batches with a fake provider', async () => {
    const { runId } = await aiDiscoveryService.startDiscovery('batch-test', { batchSize: 2, maxPersons: 3 });

    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('completed'));

    expect(runner.run).toHaveBeenCalledTimes(2);
    expect(providers.getActive).toHaveBeenCalledOnce();
    expect(aiDiscoveryService.getProgress(runId)).toMatchObject({
      totalPersons: 3,
      totalBatches: 2,
      analyzedPersons: 3,
    });
    expect(aiDiscoveryService.getActiveDiscoveryRunId('batch-test')).toBeNull();

    const restarted = await aiDiscoveryService.startDiscovery('batch-test', { batchSize: 3, maxPersons: 3 });
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(restarted.runId)?.status).toBe('completed'));
    expect(restarted.runId).not.toBe(runId);
    expect(runner.run).toHaveBeenCalledTimes(3);
    expect(runner.run.mock.calls.every(([options]) => options.persist === false)).toBe(true);
  });

  it('keeps discovery transcripts when AI debug mode is enabled', async () => {
    process.env.ENABLE_AI_DEBUG = '1';
    try {
      const { runId } = await aiDiscoveryService.startDiscovery('debug-test', { batchSize: 1, maxPersons: 1 });
      await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('completed'));
      expect(runner.run).toHaveBeenCalledWith(expect.objectContaining({ persist: true }));
    } finally {
      delete process.env.ENABLE_AI_DEBUG;
    }
  });

  it('avoids starting provider work if cancelled while reading provider settings', async () => {
    providers.getActive.mockImplementationOnce(async () => {
      aiDiscoveryService.cancelDiscovery('cancel-test');
      return { id: 'api-provider', name: 'API provider', type: 'api', enabled: true };
    });

    const { runId } = await aiDiscoveryService.startDiscovery('cancel-test', { batchSize: 1, maxPersons: 1 });
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('cancelled'));
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('retains an active run when completed history reaches its storage limit', async () => {
    runner.run.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => ({
      done: new Promise(resolve => {
        signal.addEventListener('abort', () => resolve({ metadata: { success: false }, output: '' }), { once: true });
      }),
    }));
    const active = await aiDiscoveryService.startDiscovery('eviction-active-test', { batchSize: 1, maxPersons: 1 });
    await vi.waitFor(() => expect(runner.run).toHaveBeenCalled());

    const completedRuns = await Promise.all(
      Array.from({ length: 101 }, (_, index) => aiDiscoveryService.startDiscovery(`eviction-history-${index}`, {
        batchSize: 1,
        maxPersons: 1,
      })),
    );
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(completedRuns.at(-1)!.runId)?.status).toBe('completed'));

    expect(aiDiscoveryService.getProgress(active.runId)?.status).toBe('running');
    expect(aiDiscoveryService.getActiveDiscoveryRunId('eviction-active-test')).toBe(active.runId);
  });

  it('rejects a duplicate start for the same database and releases the guard after provider failure', async () => {
    runner.run.mockImplementation(() => ({
      done: Promise.resolve({ metadata: { success: false, error: 'provider unavailable' }, output: '' }),
    }));

    const { runId } = await aiDiscoveryService.startDiscovery('failure-test', { batchSize: 1, maxPersons: 1 });
    await expect(aiDiscoveryService.startDiscovery('failure-test')).rejects.toThrow(DiscoveryRunConflictError);
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('failed'));
    await vi.waitFor(() => expect(aiDiscoveryService.getActiveDiscoveryRunId('failure-test')).toBeNull());
  });

  it('cancels the in-flight provider run and releases the database guard', async () => {
    runner.run.mockImplementation(({ signal }: { signal: AbortSignal }) => ({
      done: new Promise(resolve => {
        signal.addEventListener('abort', () => resolve({ metadata: { success: false }, output: '' }), { once: true });
      }),
    }));

    const { runId } = await aiDiscoveryService.startDiscovery('cancel-test', { batchSize: 1, maxPersons: 1 });
    await vi.waitFor(() => expect(runner.run).toHaveBeenCalled());
    expect(aiDiscoveryService.cancelDiscovery('cancel-test')).toEqual({ runId });
    expect(runner.run.mock.calls[0][0].signal.aborted).toBe(true);
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('cancelled'));
    await vi.waitFor(() => expect(aiDiscoveryService.getActiveDiscoveryRunId('cancel-test')).toBeNull());
  });

  it('releases the guard when the provider run rejects', async () => {
    runner.run.mockImplementationOnce(() => ({ done: Promise.reject(new Error('provider transport error')) }));

    const { runId } = await aiDiscoveryService.startDiscovery('rejection-test', { batchSize: 1, maxPersons: 1 });
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('failed'));
    await vi.waitFor(() => expect(aiDiscoveryService.getActiveDiscoveryRunId('rejection-test')).toBeNull());

    const retry = await aiDiscoveryService.startDiscovery('rejection-test', { batchSize: 1, maxPersons: 1 });
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(retry.runId)?.status).toBe('completed'));
  });

  it('accepts raw CLI output without mixing in provider metadata', async () => {
    providers.getActive.mockResolvedValue({
      id: 'cli-provider',
      name: 'CLI provider',
      type: 'cli',
      enabled: true,
      defaultModel: 'test-model',
    });
    const { runId } = await aiDiscoveryService.startDiscovery('cli-test', { batchSize: 1, maxPersons: 1 });
    await vi.waitFor(() => expect(aiDiscoveryService.getProgress(runId)?.status).toBe('completed'));
    expect(runner.run).toHaveBeenCalledWith(expect.objectContaining({ provider: expect.objectContaining({ type: 'cli' }) }));
  });
});

describe('full AI discovery route', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/ai-discovery', aiDiscoveryRouter);

  afterEach(() => vi.restoreAllMocks());

  it.each([
    [{ batchSize: 0 }],
    [{ batchSize: -1 }],
    [{ batchSize: 1.5 }],
    [{ batchSize: '50' }],
    [{ maxPersons: 0 }],
    [{ maxPersons: FULL_DISCOVERY_LIMITS.maxPersons + 1 }],
  ])('returns 400 without starting a run for invalid options: %j', async (body) => {
    const start = vi.spyOn(aiDiscoveryService, 'startDiscovery');

    const response = await request(app).post('/api/ai-discovery/route-test/start').send(body).expect(400);

    expect(response.body.success).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it('returns the active run id when a concurrent start conflicts', async () => {
    vi.spyOn(aiDiscoveryService, 'startDiscovery').mockRejectedValue(new DiscoveryRunConflictError('discovery-route-test'));

    const response = await request(app).post('/api/ai-discovery/route-test/start').send({}).expect(409);

    expect(response.body).toMatchObject({ success: false, data: { runId: 'discovery-route-test' } });
  });

  it('requests cancellation through the database-scoped route', async () => {
    vi.spyOn(aiDiscoveryService, 'cancelDiscovery').mockReturnValue({ runId: 'discovery-route-test' });

    const response = await request(app).post('/api/ai-discovery/route-test/cancel').expect(200);

    expect(response.body).toMatchObject({ success: true, data: { runId: 'discovery-route-test' } });
  });

  it('returns 404 when there is no active discovery to cancel', async () => {
    vi.spyOn(aiDiscoveryService, 'cancelDiscovery').mockReturnValue(null);

    const response = await request(app).post('/api/ai-discovery/route-test/cancel').expect(404);

    expect(response.body.success).toBe(false);
  });
});
