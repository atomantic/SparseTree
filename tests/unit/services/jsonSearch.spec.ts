import { describe, expect, it } from 'vitest';
import { createJsonSearch } from '../../../server/src/services/json-search.js';

const search = createJsonSearch(async () => ({
  person: { name: 'Example Person', living: false, parents: [], children: [], lifespan: '' },
}));

describe('JSON search ignored filters', () => {
  it('reports requested filters that JSON search cannot apply', async () => {
    const result = await search.search('db', { hasPhoto: true, generationMin: 0, generationMax: 3 });

    expect(result.ignoredFilters).toEqual(['hasPhoto', 'generationsAway']);
  });

  it('omits ignored filters when none were requested', async () => {
    const result = await search.search('db', { q: 'Example' });

    expect(result).not.toHaveProperty('ignoredFilters');
  });
});
