import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDatabaseInfo: vi.fn(),
  getFavoritesInDatabase: vi.fn(),
  queryAll: vi.fn(),
  resolveId: vi.fn(),
  batchFetchPersons: vi.fn(),
}));

vi.mock('../../../server/src/services/database.service.ts', () => ({
  databaseService: { getDatabaseInfo: mocks.getDatabaseInfo },
}));
vi.mock('../../../server/src/services/favorites.service.ts', () => ({
  favoritesService: { getFavoritesInDatabase: mocks.getFavoritesInDatabase },
}));
vi.mock('../../../server/src/services/deaths.service.ts', () => ({
  deathsService: { listUnusualDeaths: vi.fn() },
}));
vi.mock('../../../server/src/db/postgres.service.ts', () => ({
  postgresService: { queryAll: mocks.queryAll },
}));
vi.mock('../../../server/src/services/id-mapping.service.ts', () => ({
  idMappingService: { resolveId: mocks.resolveId },
}));
vi.mock('../../../server/src/utils/batchFetchPersons.ts', () => ({
  batchFetchPersons: mocks.batchFetchPersons,
}));

import { sparseTreeService } from '../../../server/src/services/sparse-tree.service.ts';

describe('sparseTreeService.getSparseTree', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDatabaseInfo.mockResolvedValue({ rootId: 'root' });
    mocks.getFavoritesInDatabase.mockResolvedValue([{
      personId: 'ancestor',
      favorite: {
        isFavorite: true,
        whyInteresting: 'Saved in favorites',
        tags: ['immigrant'],
        addedAt: '2026-12-28T00:00:00.000Z',
      },
    }]);
    mocks.resolveId.mockImplementation(async (id: string) => id);
    mocks.queryAll.mockResolvedValue([{ parent_id: 'ancestor', parent_role: 'father' }]);
    mocks.batchFetchPersons.mockResolvedValue(new Map([
      ['root', { name: 'Root', lifespan: '1900–1980' }],
      ['ancestor', { name: 'Ancestor', lifespan: '1870–1940' }],
    ]));
  });

  it('returns the saved favorite note and tags on its sparse tree node', async () => {
    const result = await sparseTreeService.getSparseTree('db');

    expect(mocks.getFavoritesInDatabase).toHaveBeenCalledWith('db');
    expect(result.root.children).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'ancestor',
        isFavorite: true,
        whyInteresting: 'Saved in favorites',
        tags: ['immigrant'],
      }),
    ]));
  });
});
