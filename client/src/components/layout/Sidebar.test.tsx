import { describe, expect, it } from 'vitest';
import { extractDbIdFromPath } from './Sidebar';

describe('extractDbIdFromPath', () => {
  it.each([
    '/tree/tree123',
    '/search/tree123',
    '/path/tree123',
    '/person/tree123/person456',
    '/favorites/sparse-tree/tree123',
    '/db/tree123/favorites',
    '/verify/tree123',
  ])('identifies the tree in %s', (path) => {
    expect(extractDbIdFromPath(path)).toBe('tree123');
  });

  it.each(['/', '/favorites', '/settings/browser', '/tree', '/db/'])(
    'does not identify a tree in %s', (path) => {
      expect(extractDbIdFromPath(path)).toBeNull();
    },
  );
});
