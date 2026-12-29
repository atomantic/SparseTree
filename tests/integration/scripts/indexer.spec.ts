import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFamilySearchResponse } from '../../utils/fixtures.ts';

const cli = fileURLToPath(new URL('../../../scripts/index.ts', import.meta.url));
const rebuildCli = fileURLToPath(new URL('../../../scripts/rebuild.ts', import.meta.url));
const exec = promisify(execFile);
const fetchStub = new URL('../../__fixtures__/indexer-fetch.mjs', import.meta.url).href;

const rootId = 'ROOT-001';
const fatherId = 'FATH-001';
const motherId = 'MOTH-001';
const grandparentId = 'GRND-001';
const people = {
  [rootId]: createFamilySearchResponse({ id: rootId, parents: [fatherId, motherId] }),
  [fatherId]: createFamilySearchResponse({ id: fatherId, parents: [grandparentId] }),
  [grandparentId]: createFamilySearchResponse({ id: grandparentId }),
  [motherId]: createFamilySearchResponse({ id: motherId, gender: 'Female' }),
};
const allIds = Object.keys(people).sort();
const initialResponses = Object.fromEntries(
  Object.entries(people).map(([id, body]) => [id, { body }])
);
const sessionError = 'FamilySearch session expired. Log in again and restart indexing.';
const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;

describe('FamilySearch indexer CLI', () => {
  let directory: string;
  let cache: string;
  let tree: string;
  let schema: string;
  let databaseUrl: string;
  let admin: Pool | undefined;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sparsetree-indexer-'));
    cache = join(directory, 'data', 'provider-cache', 'familysearch');
    tree = join(directory, 'data', `db-${rootId}.json`);
    await mkdir(cache, { recursive: true });
    databaseUrl = '';
    if (connectionString) {
      schema = directory.split('sparsetree-indexer-').at(-1)!.toLowerCase();
      schema = `indexer_${process.pid}_${schema}`;
      admin = new Pool({ connectionString });
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const url = new URL(connectionString);
      url.searchParams.set('options', `-c search_path=${schema}`);
      databaseUrl = url.href;
    }
  });

  afterEach(async () => {
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
      admin = undefined;
    }
    await rm(directory, { recursive: true, force: true });
  });

  async function run(
    responses: Record<string, { body?: Record<string, unknown>; status?: number; waitForStop?: boolean }>,
    { cacheMode = 'none', max, stopAt }: { cacheMode?: string; max?: number; stopAt?: string } = {},
  ) {
    await writeFile(join(directory, 'familysearch-responses.json'), JSON.stringify(responses));
    const args = ['--import', fetchStub, cli, rootId, `--cache=${cacheMode}`];
    if (max !== undefined) args.push(`--max=${max}`);
    const child = spawn(process.execPath, args, {
      cwd: directory,
      env: { ...process.env, DATABASE_URL: databaseUrl, FS_ACCESS_TOKEN: 'test-token' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let stopped = false;
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      if (!stopped && stopAt && stdout.includes(`Requested ${stopAt}\n`)) {
        stopped = child.kill('SIGINT');
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 12_000);
    try {
      const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      expect(signal, stderr).toBeNull();
      const requests = stdout.split('\n').filter(line => line.startsWith('Requested '))
        .map(line => line.slice('Requested '.length));
      return { code, requests, stderr, stdout };
    } finally {
      clearTimeout(timer);
    }
  }

  async function expectTree(expectedIds: string[]) {
    const database = JSON.parse(await readFile(tree, 'utf8'));
    expect(Object.keys(database).sort()).toEqual(expectedIds);
    if (admin) {
      const { rows } = await admin.query<{ external_id: string }>(`
        SELECT identity.external_id
        FROM "${schema}".database_membership AS membership
        JOIN "${schema}".external_identity AS identity USING (person_id)
        ORDER BY identity.external_id
      `);
      expect(rows.map(row => row.external_id)).toEqual(expectedIds);
    }
    return database;
  }

  async function seedTree(max?: number) {
    if (max !== undefined) tree = join(directory, 'data', `db-${rootId}-${max}.json`);
    await Promise.all(Object.entries(people).map(([id, fixture]) =>
      writeFile(join(cache, `${id}.json`), JSON.stringify(fixture))
    ));
    expect(await run({}, { cacheMode: 'all', max })).toMatchObject({ code: 0, requests: [] });
    await expectTree(allIds);
  }

  it('rebuilds an indexed tree with missing cache records and skips a GEDCOM tree', async () => {
    await seedTree(4);
    const original = await expectTree(allIds);
    const gedcom = join(directory, 'data', 'db-imported-family.json');
    const gedcomContents = '{"1": {"name":"GEDCOM Root","living":false,"parents":[],"children":[]}}\n';
    await writeFile(gedcom, gedcomContents);
    const rebuild = () => exec(process.execPath, [rebuildCli, '--all'], {
      cwd: directory, env: { ...process.env, DATABASE_URL: databaseUrl },
    });

    expect((await rebuild()).stdout).toContain('Processed: 4, Kept from saved tree: 0');
    await expectTree(allIds);

    await rm(join(cache, `${fatherId}.json`));
    expect((await rebuild()).stdout).toContain('Processed: 3, Kept from saved tree: 1');
    const rebuilt = await expectTree(allIds);
    expect(rebuilt[fatherId]).toEqual(original[fatherId]);
    expect(rebuilt[grandparentId].children).toEqual([fatherId]);
    expect(await readFile(gedcom, 'utf8')).toBe(gedcomContents);
  }, 15_000);

  it.skipIf(!connectionString)('prunes only cache files absent from both PostgreSQL and local trees', async () => {
    await seedTree();
    await writeFile(join(directory, 'data', 'db-local.json'), '{"LOCAL-001": {}}');
    await writeFile(join(cache, 'LOCAL-001.json'), '{}');
    await writeFile(join(cache, 'ORPH-001.json'), '{}');
    const pruneCli = fileURLToPath(new URL('../../../scripts/prune.ts', import.meta.url));
    await exec(process.execPath, [pruneCli], {
      cwd: directory, env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    expect((await readdir(cache)).sort()).toEqual([...allIds, 'LOCAL-001'].sort().map(id => `${id}.json`));
    expect(await readdir(join(directory, 'data', 'pruned'))).toEqual(['ORPH-001.json']);
  });

  it.each([3, undefined])('indexes shared ancestors once with generation limit %s', async (max) => {
    const sharedId = 'SHRD-001';
    const sharedFatherId = 'SHRF-001';
    const sharedMotherId = 'SHRM-001';
    const beyondLimitId = 'DEEP-001';
    const branches: [string, string[]][] = [
      [rootId, [fatherId, motherId]],
      [fatherId, [grandparentId, 'SIDE-001']],
      [grandparentId, [sharedId, 'SIDE-002']],
      [motherId, [sharedId, 'SIDE-003']],
      [sharedId, [sharedFatherId, sharedMotherId]],
      [sharedFatherId, [beyondLimitId]],
      [sharedMotherId, []],
      ['SIDE-001', []],
      ['SIDE-002', []],
      ['SIDE-003', []],
      [beyondLimitId, []],
    ];
    const responses = Object.fromEntries(branches.map(([id, parents]) => [
      id, { body: createFamilySearchResponse({ id, parents }) },
    ]));
    const expectedIds = Object.keys(responses)
      .filter(id => max === undefined || id !== beyondLimitId).sort();

    const result = await run(responses, { max });
    expect(result.code, result.stderr).toBe(0);
    expect(result.requests.sort()).toEqual(expectedIds);
    expect(result.stdout.match(/SHRD-001 \(/g)).toHaveLength(1);
    if (max !== undefined) tree = join(directory, 'data', `db-${rootId}-${max}.json`);
    await expectTree(expectedIds);
  }, 15_000);

  it('finishes from the cache after a session expires during a refresh', async () => {
    await seedTree();
    const result = await run({
      [rootId]: initialResponses[rootId],
      [fatherId]: { status: 401 },
    });
    expect(result).toMatchObject({ code: 1, requests: [rootId, fatherId] });
    expect(result.stderr.trim().split('\n').at(-1)).toBe(sessionError);
    await expectTree(allIds);
  });

  it('switches to the cache immediately for an expired session in complete mode', async () => {
    await seedTree();
    await writeFile(join(cache, `${motherId}.json`), '{');
    const result = await run({ [fatherId]: { status: 401 } }, { cacheMode: 'complete' });
    expect(result).toMatchObject({ code: 1, requests: [fatherId] });
    expect(result.stderr).toContain(sessionError);
    await expectTree(allIds);
  });

  it('uses the saved person and walks their ancestors after an individual request fails', async () => {
    await seedTree();
    const result = await run({
      ...initialResponses,
      [fatherId]: { status: 403, body: { errors: [{ message: 'Unable to read Person' }] } },
    });
    expect(result).toMatchObject({ code: 0, requests: [rootId, fatherId, grandparentId, motherId] });
    const database = await expectTree(allIds);
    expect(database[grandparentId].children).toEqual([fatherId]);
  });

  it('stops remote requests on SIGINT and preserves the prior tree even with a missing cache entry', async () => {
    await seedTree();
    await rm(join(cache, `${grandparentId}.json`));
    const responses = { ...initialResponses, [fatherId]: { waitForStop: true } };
    const result = await run(responses, { stopAt: fatherId });
    expect(result).toMatchObject({ code: 0, requests: [rootId, fatherId] });
    const database = await expectTree(allIds);
    expect(database[grandparentId].children).toEqual([fatherId]);

    // A complete later run still applies a real provider relationship removal.
    expect(await run({
      [rootId]: initialResponses[rootId],
      [fatherId]: { body: createFamilySearchResponse({ id: fatherId }) },
      [motherId]: initialResponses[motherId],
    })).toMatchObject({ code: 0, requests: [rootId, fatherId, motherId] });
    await expectTree([fatherId, motherId, rootId].sort());
  });

  it('saves people fetched before Stop on a first run', async () => {
    const result = await run({
      [rootId]: initialResponses[rootId],
      [fatherId]: { waitForStop: true },
    }, { stopAt: fatherId });
    expect(result).toMatchObject({ code: 0, requests: [rootId, fatherId] });
    await expectTree([rootId]);
  });

  it('leaves the prior tree untouched when nobody can be loaded', async () => {
    await seedTree();
    const before = await readFile(tree, 'utf8');
    await rm(join(cache, `${rootId}.json`));
    const result = await run({ [rootId]: { status: 401 } });
    expect(result).toMatchObject({ code: 1, requests: [rootId] });
    expect(result.stderr).toContain(sessionError);
    expect(await readFile(tree, 'utf8')).toBe(before);
    await expectTree(allIds);
  });
});
