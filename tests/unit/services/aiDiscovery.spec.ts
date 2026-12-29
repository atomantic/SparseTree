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
  logger: { start: vi.fn(), done: vi.fn(), error: vi.fn(), warn: vi.fn(), data: vi.fn(), ok: vi.fn(), skip: vi.fn() },
}));

import { databaseService } from '../../../server/src/services/database.service.js';
import { favoritesService } from '../../../server/src/services/favorites.service.js';
import { aiDiscoveryService } from '../../../server/src/services/ai-discovery.service.js';

describe('quick AI discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    providers.getActive.mockResolvedValue({ id: 'provider', name: 'Test provider', type: 'api', enabled: true });
    runner.run.mockReturnValue({
      done: Promise.resolve({
        metadata: { success: true },
        output: '[{"personId":"PERSON-001","whyInteresting":"Notable research","suggestedTags":["historical"],"confidence":"high"}]',
      }),
    });
    vi.mocked(databaseService.getDatabase).mockResolvedValue({
      'PERSON-001': { name: 'Ada Example', lifespan: '1800-1870' },
      'PERSON-002': { name: 'Bea Example', lifespan: '1820-1890' },
    } as never);
    vi.mocked(databaseService.isPostgresEnabled).mockResolvedValue(false);
    vi.mocked(favoritesService.getFavoritesInDatabase).mockResolvedValue([]);
  });

  afterEach(() => {
    delete process.env.ENABLE_AI_DEBUG;
  });

  it('returns candidates immediately for the app review flow', async () => {
    const result = await aiDiscoveryService.quickDiscovery('family-db', { sampleSize: 1 });

    expect(result).toMatchObject({
      dbId: 'family-db',
      totalAnalyzed: 1,
      candidates: [{ personId: 'PERSON-001', name: 'Ada Example', whyInteresting: 'Notable research' }],
    });
    expect(runner.run).toHaveBeenCalledOnce();
    expect(runner.run.mock.calls[0][0]).toMatchObject({ source: 'ai-discovery', persist: false });
    expect(runner.run.mock.calls[0][0].prompt).toContain('[PERSON-001] Ada Example');
  });

  it('preserves debug transcripts for the quick discovery run', async () => {
    process.env.ENABLE_AI_DEBUG = '1';

    await aiDiscoveryService.quickDiscovery('family-db', { sampleSize: 1 });

    expect(runner.run).toHaveBeenCalledWith(expect.objectContaining({ persist: true }));
  });
});
