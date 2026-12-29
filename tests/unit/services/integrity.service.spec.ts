import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveDbId: vi.fn(),
  queryOne: vi.fn(),
  queryAll: vi.fn(),
}));

vi.mock('../../../server/src/services/database.service.js', () => ({
  databaseService: { resolveDbId: mocks.resolveDbId },
}));

vi.mock('../../../server/src/db/postgres.service.js', () => ({
  postgresService: { queryOne: mocks.queryOne, queryAll: mocks.queryAll },
}));

const { integrityService } = await import('../../../server/src/services/integrity.service.js');

const supportedProviders = ['familysearch', 'ancestry', 'wikitree'];

describe('integrity provider coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveDbId.mockResolvedValue('internal-db');
    mocks.queryOne.mockResolvedValue({ count: 0 });
    mocks.queryAll.mockResolvedValue([]);
  });

  it('counts only the three supported providers when calculating coverage', async () => {
    await integrityService.getIntegritySummary('db');

    const [query, params] = mocks.queryOne.mock.calls[0];
    expect(query).toContain('COUNT(DISTINCT ei.source) FILTER');
    expect(params).toMatchObject({ providerCount: 3, providers: supportedProviders });
  });

  it('filters unsupported providers from linked and missing coverage lists', async () => {
    mocks.queryAll.mockResolvedValue([{
      person_id: 'person-1',
      display_name: 'Example Person',
      linked_sources: '23andme,familysearch',
      generation: 2,
    }]);

    const gaps = await integrityService.getProviderCoverageGaps('db', ['familysearch', 'wikitree', '23andme']);

    expect(mocks.queryAll.mock.calls[0][0]).toContain('ei.source = ANY(@providers::text[])');
    expect(mocks.queryAll.mock.calls[0][1].providers).toEqual(['familysearch', 'wikitree']);
    expect(gaps).toEqual([{
      personId: 'person-1',
      displayName: 'Example Person',
      linkedProviders: ['familysearch'],
      missingProviders: ['wikitree'],
      generation: 2,
    }]);
  });
});
