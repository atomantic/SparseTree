import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { purge } from '../../../server/src/lib/purge.ts';

const FS_ID = 'KWZJ-VKB';
const OTHER = 'KWZJ-VK2';
const unconfigured = { ...createPostgresService(), isConfigured: () => false };

describe('purge without PostgreSQL', () => {
  let dataDir: string;
  const put = async (file: string, content = '{}') => {
    await mkdir(path.dirname(path.join(dataDir, file)), { recursive: true });
    await writeFile(path.join(dataDir, file), content);
  };
  const has = (file: string) => existsSync(path.join(dataDir, file));
  const snapshot = async () => (await readdir(dataDir, { recursive: true })).sort();

  const caches = [
    `scrape/${FS_ID}.json`, `provider-cache/familysearch/${FS_ID}.json`,
  ];
  const personal = [
    'augment/' + FS_ID + '.json', `favorites/tree/${FS_ID}.json`, `photos/${FS_ID}.jpg`,
    `photos/${FS_ID}-familysearch.png`, `pruned/${FS_ID}.json`,
  ];
  const unrelated = [
    `provider-cache/familysearch/${OTHER}.json`, `photos/${OTHER}.jpg`, `augment/${OTHER}.json`, 'ai/runs/1/metadata.json',
    'favorites/tree/OTHER-01.json', 'provider-config.json', 'genealogy-providers.json',
  ];

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'sparsetree-purge-'));
    for (const file of [...caches, ...personal, ...unrelated]) await put(file);
    await put('provider-cache/familysearch/CHILD-01.json', JSON.stringify({ parents: [FS_ID] }));
    await put('db-ROOT-001.json', JSON.stringify({ 'ROOT-001': { parents: [FS_ID] } }));
  });
  afterEach(() => rm(dataDir, { recursive: true, force: true }));

  const run = (options: { ids?: string[]; erase?: boolean; dryRun?: boolean } = {}) =>
    purge({ ids: [FS_ID], dataDir, store: unconfigured, ...options });

  it('clears only caches by default, even with nested folders', async () => {
    const result = await run();
    expect(result.files).toEqual([...caches, 'provider-cache/familysearch/CHILD-01.json', 'db-ROOT-001.json'].sort());
    for (const file of [...personal, ...unrelated]) expect(has(file), file).toBe(true);
    for (const file of caches) expect(has(file), file).toBe(false);
  });

  it('erases every file named after the person and keeps the rest', async () => {
    const result = await run({ erase: true });
    expect(result.databaseSkipped).toBe(true);
    for (const file of [...caches, ...personal]) expect(has(file), file).toBe(false);
    for (const file of unrelated) expect(has(file), file).toBe(true);
  });

  it('follows provider IDs recorded in augmentation files', async () => {
    await put(`augment/${FS_ID}.json`, JSON.stringify({ platforms: [{ platform: 'ancestry', externalId: '999000111' }] }));
    await put('provider-cache/ancestry/999000111.json');
    await run({ ids: ['999000111'], erase: true });
    expect(has('provider-cache/ancestry/999000111.json')).toBe(false);
    for (const file of personal) expect(has(file), file).toBe(false);
  });

  it('changes nothing on a dry run', async () => {
    const before = await snapshot();
    expect((await run({ dryRun: true })).files).toContain(`provider-cache/familysearch/${FS_ID}.json`);
    expect((await run({ erase: true, dryRun: true })).files).toContain(`augment/${FS_ID}.json`);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses to erase a tree root', async () => {
    await put(`db-${FS_ID}-10.json`, JSON.stringify({ [FS_ID]: { parents: [] } }));
    const before = await snapshot();
    await expect(run({ erase: true })).rejects.toThrow('Remove that root first');
    expect(await snapshot()).toEqual(before);
  });

  it.each(['', '   ', '..', '../person', `a/${FS_ID}`, '1', 'name', 'parents'])('rejects the unsafe ID %j', async id => {
    const before = await snapshot();
    await expect(run({ ids: [id], erase: true })).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });

  it('does not treat part of an ID as a match', async () => {
    expect((await run({ ids: ['KWZJ-VK'], erase: true })).files).toEqual([]);
  });
});
