import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  queryOne: vi.fn(),
  queryAll: vi.fn(),
  resolveId: vi.fn(),
  getExternalId: vi.fn(),
  getPerson: vi.fn(),
  getAllOverridesForPerson: vi.fn(),
  getClaimsForPerson: vi.fn(),
  getParsedCachedData: vi.fn(),
}));

vi.mock('../../../server/src/db/postgres.service.ts', () => ({
  postgresService: { queryOne: mocks.queryOne, queryAll: mocks.queryAll },
}));
vi.mock('../../../server/src/services/id-mapping.service.ts', () => ({
  idMappingService: { resolveId: mocks.resolveId, getExternalId: mocks.getExternalId },
}));
vi.mock('../../../server/src/services/person.service.ts', () => ({
  personService: { getPerson: mocks.getPerson },
}));
vi.mock('../../../server/src/services/local-override.service.ts', () => ({
  localOverrideService: {
    getAllOverridesForPerson: mocks.getAllOverridesForPerson,
    getClaimsForPerson: mocks.getClaimsForPerson,
  },
}));
vi.mock('../../../server/src/services/familysearch-refresh.service.ts', () => ({
  familySearchRefreshService: { getParsedCachedData: mocks.getParsedCachedData },
}));

import { familySearchUploadService } from '../../../server/src/services/familysearch-upload.service.ts';

describe('FamilySearch upload alias comparison', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveId.mockResolvedValue('person-1');
    mocks.getExternalId.mockResolvedValue('FS-1');
    mocks.getPerson.mockResolvedValue({ id: 'person-1', name: 'Example Person' });
    mocks.getAllOverridesForPerson.mockResolvedValue({ personOverrides: [], eventOverrides: [] });
    mocks.getClaimsForPerson.mockResolvedValue([
      { value: 'Local Alias' },
      { value: 'FamilySearch Alias' },
    ]);
    mocks.queryOne.mockResolvedValue({ display_name: 'Example Person', living: false });
    mocks.queryAll.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM vital_event')) return [];
      if (sql.includes('FROM life_event')) return [];
      if (sql.includes('FROM claim')) {
        expect(sql).toContain("source = 'familysearch'");
        return [{ value_text: 'FamilySearch Alias' }];
      }
      return [];
    });
    mocks.getParsedCachedData.mockReturnValue(undefined);
  });

  it('offers local aliases for upload and treats FamilySearch aliases as already present', async () => {
    const comparison = await familySearchUploadService.compareForUpload('db-1', 'person-1');

    const aliasDifference = comparison.differences.find(difference => difference.field === 'alternateNames');
    expect(aliasDifference).toMatchObject({
      localValue: ['Local Alias'],
      fsValue: ['FamilySearch Alias'],
      canUpload: true,
    });
    expect(comparison.fsData.alternateNames).toEqual(['FamilySearch Alias']);
  });
});
