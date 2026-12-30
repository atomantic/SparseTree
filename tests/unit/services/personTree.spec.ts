import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonWithId, TreeNode } from '@fsf/shared';
import { createServerApp } from '../../../server/src/lib/http.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { personService } from '../../../server/src/services/person.service.ts';

const people = new Map<string, PersonWithId>();
const add = (id: string, parents: (string | null)[] = [], children: string[] = []) =>
  people.set(id, { id, canonicalId: id, name: id, lifespan: '', parents, children } as PersonWithId);

const names = (node: TreeNode): unknown => node.children ? [node.name, ...node.children.map(names)] : node.name;
const tree = async (depth = 5, direction: 'ancestors' | 'descendants' = 'ancestors') =>
  (await personService.getPersonTree('db', 'root', depth, direction))!;

let single: ReturnType<typeof vi.spyOn>;
let batch: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.restoreAllMocks();
  people.clear();
  single = vi.spyOn(databaseService, 'getPerson').mockImplementation(async (_db, id) => people.get(id) ?? null);
  batch = vi.spyOn(databaseService, 'getPersonsBatch')
    .mockImplementation(async ids => ids.flatMap(id => people.has(id) ? [people.get(id)!] : []));
});

describe('person tree traversal', () => {
  it('loads one batch per level and keeps parent order, skipping empty slots', async () => {
    add('root', ['father', 'mother']);
    add('father', [null, 'grandmother']);
    add('mother', ['grandfather']);
    add('grandmother');
    add('grandfather');

    expect(names(await tree())).toEqual(['root', ['father', 'grandmother'], ['mother', 'grandfather']]);
    expect(single).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls).toEqual([
      [['father', 'mother'], 'db'],
      [['grandmother', 'grandfather'], 'db'],
    ]);
  });

  it('stops at the depth bound and marks nodes that have more relatives', async () => {
    add('root', ['father']);
    add('father', ['grandfather']);
    add('grandfather');

    const result = await tree(1);

    expect(result.children).toEqual([expect.objectContaining({ id: 'father', _collapsed: true })]);
    expect(result.children![0].children).toBeUndefined();
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('repeats a shared ancestor on each branch without loading it twice', async () => {
    add('root', ['father', 'mother']);
    add('father', ['shared']);
    add('mother', ['shared']);
    add('shared');

    expect(names(await tree())).toEqual(['root', ['father', 'shared'], ['mother', 'shared']]);
    expect(batch.mock.calls.flatMap(call => call[0])).toEqual(['father', 'mother', 'shared']);
  });

  it.each(['ancestors', 'descendants'] as const)('shows a repeated relative once and stops there (%s)', async direction => {
    const link = (id: string, next: string[]) =>
      direction === 'ancestors' ? add(id, next) : add(id, [], next);
    link('root', ['other']);
    link('other', ['root']);

    const result = await tree(15, direction);

    expect(names(result)).toEqual(['root', ['other', 'root']]);
    expect(result.children![0].children![0]).toMatchObject({ id: 'root', _collapsed: true });
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('stops at a self-parent without another lookup', async () => {
    add('root', ['root']);

    const result = await tree();

    expect(names(result)).toEqual(['root', 'root']);
    expect(result.children![0]).toMatchObject({ _collapsed: true });
    expect(batch).not.toHaveBeenCalled();
  });

  it('detects a cycle through a second id for the same person', async () => {
    add('root', ['father']);
    add('father', ['alias']);
    people.set('alias', { ...people.get('root')!, id: 'alias' });

    expect(names(await tree(15))).toEqual(['root', ['father', 'root']]);
  });

  it('keeps expanding the other parent beside a repeated one', async () => {
    add('root', ['father']);
    add('father', ['root', 'grandmother']);
    add('grandmother', ['elder']);
    add('elder');

    expect(names(await tree(15))).toEqual(['root', ['father', 'root', ['grandmother', 'elder']]]);
  });

  it('shows a relative that cannot be loaded as Unknown', async () => {
    add('root', ['gone']);

    expect((await tree()).children).toEqual([{ id: 'gone', name: 'Unknown', lifespan: '' }]);
  });

  it('returns null for a missing root', async () => {
    expect(await personService.getPersonTree('db', 'root', 5, 'ancestors')).toBeNull();
  });
});

describe('person tree route parameters', () => {
  const service = { getPersonTree: vi.fn() };
  const app = createServerApp();
  app.use('/api/persons', createPersonRoutes({ personService: service as never }));

  beforeEach(() => {
    service.getPersonTree.mockReset().mockResolvedValue({ id: 'root' });
  });

  it.each([
    ['', 5], ['?depth=abc', 5], ['?depth=0', 1], ['?depth=-3', 1], ['?depth=999', 15], ['?depth=7', 7],
  ])('bounds depth for "%s"', async (query, depth) => {
    await request(app).get(`/api/persons/db/root/tree${query}`).expect(200);

    expect(service.getPersonTree).toHaveBeenCalledWith('db', 'root', depth, 'ancestors');
  });

  it('accepts descendants', async () => {
    await request(app).get('/api/persons/db/root/tree?direction=descendants').expect(200);

    expect(service.getPersonTree).toHaveBeenCalledWith('db', 'root', 5, 'descendants');
  });

  it.each(['direction=sideways', 'direction=ancestors&direction=descendants'])('rejects %s', async query => {
    const response = await request(app).get(`/api/persons/db/root/tree?${query}`).expect(400);

    expect(response.body).toEqual({ success: false, error: "direction must be 'ancestors' or 'descendants'" });
    expect(service.getPersonTree).not.toHaveBeenCalled();
  });
});
