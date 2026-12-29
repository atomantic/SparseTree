import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(), createClient: vi.fn(), writeFileSync: vi.fn(), unlinkSync: vi.fn(), existsSync: vi.fn(),
  getCanonicalId: vi.fn(), registerExternalId: vi.fn(), syncPeople: vi.fn(), getPerson: vi.fn(),
  transaction: vi.fn(), tx: { run: vi.fn(), queryOne: vi.fn(), queryAll: vi.fn() },
}));
vi.mock('fs', () => ({ default: { writeFileSync: mocks.writeFileSync, unlinkSync: mocks.unlinkSync, existsSync: mocks.existsSync, mkdirSync: vi.fn() } }));
vi.mock('../../../server/src/lib/familysearch/client.ts', () => ({ createFamilySearchClient: mocks.createClient }));
vi.mock('../../../server/src/services/browser.service.ts', () => ({ browserService: {
  verifyAndReconnect: async () => true, getFamilySearchToken: async () => ({ token: 'fixture-token' }),
} }));
vi.mock('../../../server/src/services/provider.service.ts', () => ({ providerService: { ensureAuthenticated: vi.fn() } }));
vi.mock('../../../server/src/services/id-mapping.service.ts', () => ({ idMappingService: {
  resolveId: async () => 'canonical-fixture', getExternalId: async () => 'OLD-153',
  getCanonicalId: mocks.getCanonicalId, registerExternalId: mocks.registerExternalId,
} }));
vi.mock('../../../server/src/db/postgres.service.ts', () => ({ postgresService: { transaction: mocks.transaction } }));
vi.mock('../../../server/src/lib/postgres-person-sync.ts', () => ({ syncPeople: mocks.syncPeople }));
vi.mock('../../../server/src/services/database.service.ts', () => ({ databaseService: { getPerson: mocks.getPerson } }));
vi.mock('../../../server/src/lib/familysearch/transformer.js', () => ({ json2person: () => ({ name: 'Fixture', living: false, parents: [], children: [] }) }));
vi.mock('../../../server/src/utils/paths.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../server/src/utils/paths.ts')>(),
  PROVIDER_CACHE_DIR: '/fixture/provider-cache',
  ensureDir: vi.fn(),
}));
vi.mock('../../../server/src/lib/logger.ts', () => ({ logger: Object.fromEntries(['auth', 'api', 'time', 'timeEnd', 'error', 'data', 'cache', 'sync', 'ok'].map(key => [key, vi.fn()])) }));
import { familySearchRefreshService } from '../../../server/src/services/familysearch-refresh.service.ts';

describe('FamilySearch PostgreSQL refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockReturnValue({ get: mocks.get });
    mocks.get.mockResolvedValue({ statusCode: 200, data: { persons: [{ id: 'NEW-153' }] } });
    mocks.transaction.mockImplementation(async work => work(mocks.tx));
    mocks.getCanonicalId.mockResolvedValue(undefined);
    mocks.registerExternalId.mockResolvedValue(true);
    mocks.syncPeople.mockResolvedValue(undefined);
    mocks.getPerson.mockResolvedValue({ id: 'canonical-fixture', name: 'Fixture' });
    mocks.existsSync.mockReturnValue(true);
  });

  it('retains the old FamilySearch ID as an alias and updates the normalized person', async () => {
    const result = await familySearchRefreshService.refreshPerson('database', 'OLD-153');
    expect(mocks.createClient).toHaveBeenCalledWith({ accessToken: 'fixture-token', maxThrottledRetries: 3 });
    expect(mocks.writeFileSync.mock.calls.map(call => call[0])).toEqual([
      '/fixture/provider-cache/familysearch/NEW-153.json',
    ]);
    expect(mocks.registerExternalId).toHaveBeenCalledWith('canonical-fixture', 'familysearch', 'NEW-153', {
      confidence: 1, preserveOwner: true, url: 'https://www.familysearch.org/tree/person/details/NEW-153',
    }, mocks.tx);
    expect(mocks.registerExternalId).toHaveBeenCalledWith('canonical-fixture', 'familysearch', 'OLD-153', {
      confidence: 0.5, preserveOwner: true, url: 'https://www.familysearch.org/tree/person/details/OLD-153',
    }, mocks.tx);
    expect(mocks.syncPeople).toHaveBeenCalledWith(mocks.tx, ['NEW-153'], expect.any(Object), new Map([['NEW-153', 'canonical-fixture']]));
    expect(mocks.tx.run).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), { lockName: 'sparsetree:json-rebuild' });
    expect(result).toMatchObject({ success: true, wasRedirected: true, newFsId: 'NEW-153' });
    expect(mocks.unlinkSync).not.toHaveBeenCalled();
  });

  it('checks again under the lock before writing a conflicting redirect', async () => {
    mocks.getCanonicalId.mockResolvedValueOnce(undefined).mockResolvedValueOnce('other-person');
    const result = await familySearchRefreshService.refreshPerson('database', 'OLD-153');
    expect(result).toMatchObject({ success: false,
      error: 'FamilySearch merged OLD-153 into NEW-153, who is already a separate person in SparseTree. Nothing was changed.',
    });
    expect(mocks.getCanonicalId).toHaveBeenLastCalledWith('familysearch', 'NEW-153', mocks.tx);
    expect(mocks.tx.run.mock.invocationCallOrder[0]).toBeLessThan(mocks.getCanonicalId.mock.invocationCallOrder[1]);
    expect(mocks.registerExternalId).not.toHaveBeenCalled();
    expect(mocks.writeFileSync).not.toHaveBeenCalled();
    expect(mocks.syncPeople).not.toHaveBeenCalled();
  });

  it('surfaces a failed database write without returning stale data or removing the old cache', async () => {
    mocks.syncPeople.mockRejectedValue(new Error('fixture transaction failed'));
    await expect(familySearchRefreshService.refreshPerson('database', 'OLD-153')).rejects.toThrow('fixture transaction failed');
    expect(mocks.getPerson).not.toHaveBeenCalled();
    expect(mocks.writeFileSync).not.toHaveBeenCalled();
    expect(mocks.unlinkSync).not.toHaveBeenCalled();
  });
});
