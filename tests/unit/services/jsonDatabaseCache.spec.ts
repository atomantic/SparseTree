import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createDatabaseService } from '../../../server/src/services/database.service.ts';
import { createJsonDatabase } from '../../../server/src/services/json-database.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';

vi.mock('../../../server/src/services/scraper.service.ts', () => ({ scraperService: { hasPhoto: () => false } }));
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const person = (name: string, extra: Record<string, unknown> = {}) => ({
  name, living: false, lifespan: '', parents: [], children: [], birth: { date: '12 March 1900' }, ...extra,
});
const graph = (name = 'Root Person') => ({
  'ROOT-001': person(name, { canonicalId: 'CANONICAL-ROOT', parents: ['PARENT-001'] }),
  'PARENT-001': person('Parent Person'),
});

describe('JSON snapshot cache', () => {
  let directory: string;
  let samples: string;
  let json: ReturnType<typeof createJsonDatabase>;
  const snapshot = (id: string, dir = directory) => path.join(dir, `db-${id}.json`);
  const write = (id: string, value: unknown = graph(), dir = directory) => writeFile(snapshot(id, dir), JSON.stringify(value));
  const reads = () => vi.mocked(readFile).mock.calls.length;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'sparsetree-cache-'));
    samples = path.join(directory, 'samples');
    await mkdir(samples);
    await write('ROOT-001');
    json = createJsonDatabase(directory, samples);
    vi.mocked(readFile).mockClear();
  });
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it('parses an unchanged file once across every kind of read', async () => {
    await json.listDatabases();
    await json.listDatabases();
    await json.getDatabaseInfo('CANONICAL-ROOT');
    await json.getDatabase('CANONICAL-ROOT');
    await json.getPerson('ROOT-001', 'PARENT-001');
    await json.getPersonsBatch(['PARENT-001']);
    await json.listPersons('ROOT-001');
    await json.getAncestorsLimited('ROOT-001', 'ROOT-001', 1);
    await json.getTreeStats('ROOT-001');
    await json.getOnThisDay('ROOT-001', 3, 12);
    expect(reads()).toBe(1);
  });

  it('shares one in-flight parse between concurrent callers', async () => {
    const [database, listing, events] = await Promise.all([
      json.getDatabase('ROOT-001'), json.listDatabases(), json.getOnThisDay('ROOT-001', 3, 12),
    ]);
    expect(database['ROOT-001'].name).toBe('Root Person');
    expect(listing).toHaveLength(1);
    expect(events).toHaveLength(2);
    expect(reads()).toBe(1);
  });

  it('reloads when the size or the modification time changes', async () => {
    await json.getDatabase('ROOT-001');
    await write('ROOT-001', graph('Renamed Root Person'));
    expect((await json.listDatabases())[0].rootName).toBe('Renamed Root Person');

    await write('ROOT-001', graph('Retitled Root Person'));
    await utimes(snapshot('ROOT-001'), new Date(0), new Date(0));
    expect((await json.getDatabase('ROOT-001'))['ROOT-001'].name).toBe('Retitled Root Person');
    expect(reads()).toBe(3);
  });

  it('forgets files deleted on disk or through the service', async () => {
    await write('OTHER-001', { 'OTHER-001': person('Other Person') });
    expect(await json.listDatabases()).toHaveLength(2);
    await rm(snapshot('OTHER-001'));
    expect(await json.listDatabases()).toHaveLength(1);
    await expect(json.getDatabase('OTHER-001')).rejects.toThrow('not found');

    await json.deleteDatabase('CANONICAL-ROOT');
    expect(await json.listDatabases()).toEqual([]);
    await expect(json.getDatabase('ROOT-001')).rejects.toThrow('not found');
  });

  it('does not cache a load that a delete overtakes', async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const contents = JSON.stringify(graph());
    // An identical version on disk would hit a wrongly repopulated cache.
    const pin = () => utimes(snapshot('ROOT-001'), new Date(0), new Date(0));
    await pin();
    vi.mocked(readFile).mockImplementationOnce(async () => { await held; return contents; });
    const stale = json.getDatabase('ROOT-001');
    await vi.waitFor(() => expect(reads()).toBe(1));
    await json.deleteDatabase('ROOT-001');
    release();
    await stale;
    await expect(json.getDatabase('ROOT-001')).rejects.toThrow('not found');
    expect(await json.listDatabases()).toEqual([]);

    await write('ROOT-001');
    await pin();
    await json.getDatabase('ROOT-001');
    expect(reads()).toBe(2);
  });

  it('retries a failed parse instead of caching it', async () => {
    await writeFile(snapshot('ROOT-001'), '{');
    await expect(json.getDatabase('ROOT-001')).rejects.toThrow(SyntaxError);
    await expect(json.getDatabase('ROOT-001')).rejects.toThrow(SyntaxError);
    expect(reads()).toBe(2);
    await write('ROOT-001');
    expect(await json.getDatabase('ROOT-001')).toEqual(graph());
  });

  it('treats missing directories as empty', async () => {
    const empty = createJsonDatabase(path.join(directory, 'absent'), path.join(directory, 'also-absent'));
    expect(await empty.listDatabases()).toEqual([]);
    expect(await empty.isRoot('ROOT-001')).toBe(false);
  });

  it.each([
    ['entry count', { maxGraphs: 1 }],
    ['total file bytes', { maxGraphBytes: 1 }],
  ])('bounds retained graphs by %s while keeping the latest and all metadata', async (_, limits) => {
    json = createJsonDatabase(directory, samples, limits);
    await write('OTHER-001', { 'OTHER-001': person('Other Person') });
    await json.listDatabases();
    await json.listDatabases();
    expect(reads()).toBe(2);
    await json.getDatabase('ROOT-001');
    await json.getDatabase('ROOT-001');
    await json.getDatabase('OTHER-001');
    const before = reads();
    await json.getDatabase('OTHER-001');
    expect(reads()).toBe(before);
    await json.getDatabase('ROOT-001');
    expect(reads()).toBe(before + 1);
  });

  it('keeps one caller\'s edits to people and listings away from the next', async () => {
    const edit = (value: { name: string; birth?: { date?: string }; parents: (string | null)[] }) => {
      value.name = 'Edited';
      value.birth!.date = 'Edited';
      value.parents.push('Edited');
    };
    edit((await json.getPerson('ROOT-001', 'ROOT-001'))!);
    edit((await json.getPersonsBatch(['ROOT-001'], 'ROOT-001'))[0]);
    edit((await json.getPersonsBatch(['ROOT-001']))[0]);
    edit((await json.listPersons('ROOT-001')).persons[0]);
    (await json.listDatabases())[0].rootName = 'Edited';
    (await json.getDatabaseInfo('ROOT-001')).rootName = 'Edited';
    delete (await json.getAncestorsLimited('ROOT-001', 'ROOT-001', 1))['PARENT-001'];

    expect(await json.getDatabase('ROOT-001')).toEqual(graph());
    expect((await json.getDatabaseInfo('ROOT-001')).rootName).toBe('Root Person');
  });

  it('refuses to delete a sample before touching the query store', async () => {
    await write('SAMPLE-001', graph(), samples);
    await expect(json.assertDeletable('SAMPLE-001')).rejects.toThrow('Cannot delete sample');

    const query = vi.fn();
    const store = createPostgresService({ pool: { query, connect: vi.fn(), end: vi.fn() } });
    vi.spyOn(store, 'isConfigured').mockReturnValue(true);
    vi.spyOn(store, 'initDb').mockResolvedValue(undefined);
    vi.spyOn(store, 'queryOne').mockResolvedValue({ populated: true });
    const postgres = createPostgresDatabase(store);
    vi.spyOn(postgres, 'getDatabaseInfo').mockResolvedValue({ id: 'SAMPLE-001', rootId: 'SAMPLE-001', filename: '', personCount: 2 });
    const remove = vi.spyOn(postgres, 'deleteDatabase').mockResolvedValue(undefined);

    await expect(createDatabaseService(store, json, postgres).deleteDatabase('SAMPLE-001')).rejects.toThrow('Cannot delete sample');
    expect(remove).not.toHaveBeenCalled();
    expect(await json.getDatabase('SAMPLE-001')).toEqual(graph());
  });
});
