import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  person: {} as Record<string, unknown>,
  eventOverrides: [] as Array<{ fieldName: string; overrideValue: string | null }>,
}));

vi.mock('../../../server/src/services/browser.service', () => ({ browserService: {} }));
vi.mock('../../../server/src/services/person.service', () => ({
  personService: { getPerson: async () => mocks.person },
}));
vi.mock('../../../server/src/services/local-override.service', () => ({
  localOverrideService: {
    getAllOverridesForPerson: async () => ({ personOverrides: [], eventOverrides: mocks.eventOverrides }),
    getClaimsForPerson: async () => [],
  },
}));
vi.mock('../../../server/src/services/id-mapping.service', () => ({
  idMappingService: { resolveId: async () => 'person-1', getExternalId: async () => 'TEST-001' },
}));
vi.mock('../../../server/src/services/familysearch-refresh.service', () => ({
  familySearchRefreshService: { getParsedCachedData: () => null },
}));
vi.mock('../../../server/src/db/postgres.service', () => ({
  postgresService: {
    queryOne: async () => ({ display_name: 'Test Person', living: false }),
    queryAll: async (sql: string) => sql.includes('FROM vital_event')
      ? [
        { event_type: 'birth', date_original: '1 January 1900', place: 'Testville' },
        { event_type: 'death', date_original: '2 February 1980', place: 'Sampletown' },
      ]
      : [],
  },
}));

import { familySearchUploadService } from '../../../server/src/services/familysearch-upload.service';

const compare = async () => {
  const { differences } = await familySearchUploadService.compareForUpload('db-1', 'person-1');
  return differences.map(({ field, localValue, canUpload }) => ({ field, localValue, canUpload }));
};

describe('compareForUpload', () => {
  beforeEach(() => {
    mocks.person = { name: 'Test Person' };
    mocks.eventOverrides = [];
  });

  it('shows dates and places that only FamilySearch has, but does not offer them for upload', async () => {
    expect(await compare()).toEqual([
      { field: 'birthDate', localValue: null, canUpload: false },
      { field: 'birthPlace', localValue: null, canUpload: false },
      { field: 'deathDate', localValue: null, canUpload: false },
      { field: 'deathPlace', localValue: null, canUpload: false },
    ]);
  });

  it('offers an edited date for upload', async () => {
    mocks.person = {
      name: 'Test Person',
      birth: { date: '1 January 1900', place: 'Testville' },
      death: { date: '2 February 1980', place: 'Sampletown' },
    };
    mocks.eventOverrides = [{ fieldName: 'birth_date', overrideValue: '3 March 1901' }];

    expect(await compare()).toEqual([
      { field: 'birthDate', localValue: '3 March 1901', canUpload: true },
    ]);
  });
});
