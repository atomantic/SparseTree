import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AncestryFamilyUnit, Database, Person } from '../../../shared/src/index.ts';
import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import { ancestryTreeRouter } from '../../../server/src/routes/ancestry-tree.routes.ts';
import { ancestryTreeService, resolvePhotoUrl } from '../../../server/src/services/ancestry-tree.service.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { PHOTOS_DIR, readPhotoIndex } from '../../../server/src/utils/paths.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Serve an in-memory parent graph as `[fatherId, motherId]` per person. */
function useGraph(parents: Record<string, (string | null)[]>): void {
  const db = Object.fromEntries(Object.entries(parents).map(([id, ids]) =>
    [id, { name: id, lifespan: '', parents: ids } as unknown as Person])) as Database;
  vi.spyOn(databaseService, 'getPerson').mockImplementation(async (_dbId, id) =>
    db[id] ? { ...db[id], id } as never : null);
  vi.spyOn(databaseService, 'getAncestorsLimited').mockResolvedValue(db);
}

/** Flatten a tree into `child>parent` lineage keys mapped to each card's expand flag. */
function cards(units: AncestryFamilyUnit[] | undefined, child: string, found: Record<string, boolean> = {}) {
  for (const unit of units ?? []) {
    for (const [card, above] of [[unit.father, unit.fatherParentUnits], [unit.mother, unit.motherParentUnits]] as const) {
      if (!card) continue;
      found[`${child}>${card.id}`] = card.hasMoreAncestors;
      cards(above, `${child}>${card.id}`, found);
    }
  }
  return found;
}

describe('ancestry tree cycle guard', () => {
  it('stops at the cycle edge and still expands the other parent', async () => {
    useGraph({ root: ['dad'], dad: ['grandpa', 'grandma'], grandpa: ['root'], grandma: ['elder'], elder: [] });

    const tree = await ancestryTreeService.getAncestryTree('db', 'root', 10);

    expect(cards(tree!.parentUnits, 'root')).toEqual({
      'root>dad': false,
      'root>dad>grandpa': false,
      'root>dad>grandpa>root': false,
      'root>dad>grandma': false,
      'root>dad>grandma>elder': false,
    });
    expect(tree!.maxGenerationLoaded).toBe(3);
  });

  it('renders a shared ancestor on every branch that reaches them', async () => {
    useGraph({ root: ['dad', 'mom'], dad: ['shared'], mom: ['shared'], shared: ['elder'], elder: [] });

    const tree = await ancestryTreeService.getAncestryTree('db', 'root', 10);

    expect(Object.keys(cards(tree!.parentUnits, 'root'))).toEqual([
      'root>dad', 'root>dad>shared', 'root>dad>shared>elder',
      'root>mom', 'root>mom>shared', 'root>mom>shared>elder',
    ]);
  });

  it('only offers expansion at max depth when a parent is new to the lineage', async () => {
    useGraph({ root: ['dad', 'mom'], dad: ['root', 'dad'], mom: ['root', 'elder'], elder: [] });

    const tree = await ancestryTreeService.getAncestryTree('db', 'root', 1);

    expect(cards(tree!.parentUnits, 'root')).toEqual({ 'root>dad': false, 'root>mom': true });
  });

  it('does not offer to expand a root who is only their own parent', async () => {
    useGraph({ root: ['root'] });

    const tree = await ancestryTreeService.getAncestryTree('db', 'root', 3);

    expect(tree!.rootPerson.hasMoreAncestors).toBe(false);
    expect(cards(tree!.parentUnits, 'root')).toEqual({ 'root>root': false });
  });

  it('seeds the lineage with the expanded person', async () => {
    useGraph({ person: ['dad'], dad: ['person'] });

    const unit = await ancestryTreeService.expandAncestry('db', 'person', undefined, 10);

    expect(cards([unit!], 'person')).toEqual({ 'person>dad': false, 'person>dad>person': false });
  });
});

describe('ancestry tree photo lookups', () => {
  const entry = (name: string) => ({ name, isSymbolicLink: () => false });

  it('scans the photo directory once per request without probing files per card', async () => {
    useGraph({ root: ['dad', 'mom'], dad: ['shared'], mom: ['shared'], shared: [] });
    const readdir = vi.spyOn(fs.promises, 'readdir')
      .mockResolvedValue([entry('shared-ancestry.png'), entry('mom-linkedin.jpg')] as never);
    const existsSync = vi.spyOn(fs, 'existsSync');

    const tree = await ancestryTreeService.getAncestryTree('db', 'root', 5);
    const unit = tree!.parentUnits![0];

    expect(unit.fatherParentUnits![0].father!.photoUrl).toBe('/api/augment/shared/ancestry-photo');
    expect(unit.motherParentUnits![0].father!.photoUrl).toBe('/api/augment/shared/ancestry-photo');
    expect(unit.mother!.photoUrl).toBe('/api/browser/photos/mom');
    expect(unit.father!.photoUrl).toBeUndefined();
    expect(readdir).toHaveBeenCalledExactlyOnceWith(PHOTOS_DIR, { withFileTypes: true });

    await ancestryTreeService.expandAncestry('db', 'root', undefined, 2);

    expect(readdir).toHaveBeenCalledTimes(2);
    expect(existsSync).not.toHaveBeenCalled();
  });

  it('treats a missing directory as empty and surfaces other read errors', async () => {
    const missing = path.join(os.tmpdir(), 'sparsetree-no-such-photo-dir');
    expect(resolvePhotoUrl('person', missing, await readPhotoIndex(missing))).toBeUndefined();

    vi.spyOn(fs.promises, 'readdir').mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(readPhotoIndex(missing)).rejects.toThrow('denied');
  });
});

describe('ancestry tree depth bounds', () => {
  const app = createServerApp();
  app.use(jsonBody());
  app.use('/api/ancestry-tree', ancestryTreeRouter);

  it.each([
    ['', 4], ['?depth=abc', 4], ['?depth=0', 1], ['?depth=-3', 1], ['?depth=15', 15], ['?depth=500', 15],
  ])('bounds GET "%s" to %i', async (query, depth) => {
    const load = vi.spyOn(ancestryTreeService, 'getAncestryTree').mockResolvedValue({} as never);

    await request(app).get(`/api/ancestry-tree/db/person${query}`).expect(200);

    expect(load).toHaveBeenCalledExactlyOnceWith('db', 'person', depth);
  });

  it.each([
    ['', 2], ['?depth=abc', 2], ['?depth=0', 1], ['?depth=-3', 1], ['?depth=10', 10], ['?depth=500', 10],
  ])('bounds expand "%s" to %i', async (query, depth) => {
    const expand = vi.spyOn(ancestryTreeService, 'expandAncestry').mockResolvedValue({} as never);

    await request(app).post(`/api/ancestry-tree/db/expand${query}`).send({ fatherId: 'father' }).expect(200);

    expect(expand).toHaveBeenCalledExactlyOnceWith('db', 'father', undefined, depth);
  });
});
