import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createAugmentationService } from '../../../server/src/services/augmentation.service.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';
import { hasLocalPhoto } from '../../../server/src/utils/paths.ts';
import { createFamilySearchResponse } from '../../utils/fixtures.ts';

const cli = fileURLToPath(new URL('../../../scripts/index.ts', import.meta.url));
const rebuildCli = fileURLToPath(new URL('../../../scripts/rebuild.ts', import.meta.url));
const migrateCli = fileURLToPath(new URL('../../../scripts/migrate.ts', import.meta.url));
const importCli = fileURLToPath(new URL('../../../scripts/migrate-local-data-to-postgres.ts', import.meta.url));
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

  async function seedCache() {
    await Promise.all(Object.entries(people).map(([id, fixture]) =>
      writeFile(join(cache, `${id}.json`), JSON.stringify(fixture))
    ));
  }

  async function seedTree(max?: number) {
    if (max !== undefined) tree = join(directory, 'data', `db-${rootId}-${max}.json`);
    await seedCache();
    expect(await run({}, { cacheMode: 'all', max })).toMatchObject({ code: 0, requests: [] });
    await expectTree(allIds);
  }

  it.skipIf(!connectionString).each(['rebuild', 'index'])(
    'preserves canonical IDs and attached local data when %s first populates PostgreSQL',
    async (command) => {
      const rootCanonicalId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
      const fatherCanonicalId = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
      const legacyFile = join(directory, 'data', 'sparsetree.db');
      const augmentDir = join(directory, 'data', 'augment');
      const photosDir = join(directory, 'data', 'photos');
      const augmentation = {
        id: fatherCanonicalId,
        platforms: [{ platform: 'ancestry', url: 'https://example.test/legacy-profile' }],
        photos: [],
        descriptions: [{ source: 'ancestry', text: 'Saved description', language: 'en' }],
        customBio: 'Saved custom biography',
        updatedAt: '2000-01-01T00:00:00Z',
      };
      const legacySql = (sql: string) => exec('python3', [
        '-c', 'import sqlite3, sys; db=sqlite3.connect(sys.argv[1]); db.executescript(sys.argv[2]); db.close()',
        legacyFile, sql,
      ]);
      await legacySql(`
        CREATE TABLE person (person_id TEXT PRIMARY KEY, display_name TEXT);
        CREATE TABLE external_identity (person_id TEXT, source TEXT, external_id TEXT, UNIQUE (source, external_id));
        CREATE TABLE description (person_id TEXT, text TEXT, source TEXT, language TEXT, created_at TEXT);
        INSERT INTO person VALUES ('${rootCanonicalId}', 'Legacy root'), ('${fatherCanonicalId}', 'Legacy father');
        INSERT INTO external_identity VALUES
          ('${rootCanonicalId}', 'familysearch', '${rootId}'),
          ('${fatherCanonicalId}', 'familysearch', '${fatherId}'),
          ('${fatherCanonicalId}', 'ancestry', '${rootId}');
        INSERT INTO description VALUES ('${fatherCanonicalId}', 'Imported description', 'custom', 'en', '2000-01-01');
      `);
      const originalSnapshot = await readFile(legacyFile);
      await Promise.all([seedCache(), mkdir(augmentDir), mkdir(photosDir)]);
      await Promise.all([
        writeFile(join(augmentDir, `${fatherCanonicalId}.json`), JSON.stringify(augmentation)),
        writeFile(join(photosDir, `${fatherCanonicalId}-ancestry.jpg`), 'fixture portrait'),
      ]);

      const runCli = (script: string, ...args: string[]) => exec(process.execPath, [script, ...args], {
        cwd: directory, env: { ...process.env, DATABASE_URL: databaseUrl },
      });
      const populate = async () => {
        if (command === 'index') {
          expect(await run({}, { cacheMode: 'all' })).toMatchObject({ code: 0, requests: [] });
        } else {
          await runCli(rebuildCli, rootId);
        }
      };
      await runCli(migrateCli);
      await populate();
      await runCli(importCli, '--sqlite', legacyFile);

      const store = createPostgresService({ pool: new Pool({ connectionString: databaseUrl }) });
      try {
        const database = createPostgresDatabase(store);
        const savedAugmentation = createAugmentationService(store, augmentDir, async () => true);
        const father = await database.getPerson(rootCanonicalId, fatherCanonicalId);
        expect(father?.id).toBe(fatherCanonicalId);
        expect(hasLocalPhoto(father!.id, 'ancestry', photosDir)).toBe(true);
        expect(await savedAugmentation.getAugmentation(father!.id)).toEqual(augmentation);
        expect(await store.queryOne('SELECT person_id, text FROM description')).toEqual({
          person_id: fatherCanonicalId, text: 'Imported description',
        });
        expect(await readFile(legacyFile)).toEqual(originalSnapshot);

        await legacySql(`UPDATE external_identity SET person_id = '01ARZ3NDEKTSV4RRFFQ69G5FAX'
          WHERE source = 'familysearch' AND external_id = '${fatherId}'`);
        await populate();
        expect((await database.getPerson(rootCanonicalId, fatherId))?.id).toBe(fatherCanonicalId);
      } finally {
        await store.closeDb();
      }
    },
  );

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

  it.skipIf(!connectionString)('uses surviving FamilySearch cache files and fetches the surviving ID after a redirect', async () => {
    const survivingFatherId = 'FATH-NEW';
    await seedTree();
    await writeFile(join(cache, `${fatherId}.json`), JSON.stringify(
      createFamilySearchResponse({ id: fatherId, name: 'Stale Pre-Merge Father', parents: [grandparentId] })
    ));
    await writeFile(join(cache, `${survivingFatherId}.json`), JSON.stringify(
      createFamilySearchResponse({ id: survivingFatherId, name: 'Surviving Father', parents: [grandparentId] })
    ));

    const store = createPostgresService({ pool: new Pool({ connectionString: databaseUrl }) });
    try {
      const rootRow = await store.queryOne<{ person_id: string }>(
        `SELECT person_id FROM external_identity WHERE source = 'familysearch' AND external_id = @id`,
        { id: rootId },
      );
      const fatherRow = await store.queryOne<{ person_id: string }>(
        `SELECT person_id FROM external_identity WHERE source = 'familysearch' AND external_id = @id`,
        { id: fatherId },
      );
      const dbId = rootRow!.person_id;
      const fatherPersonId = fatherRow!.person_id;

      await store.transaction(async (tx) => {
        await tx.run(
          `UPDATE external_identity SET confidence = 0.5 WHERE source = 'familysearch' AND external_id = @id`,
          { id: fatherId },
        );
        await tx.run(
          `INSERT INTO external_identity (person_id, source, external_id, confidence, last_seen_at)
           VALUES (@personId, 'familysearch', @externalId, 1.0, CURRENT_TIMESTAMP)`,
          { personId: fatherPersonId, externalId: survivingFatherId },
        );
        await tx.run(
          `UPDATE person SET display_name = 'Surviving Father' WHERE person_id = @personId`,
          { personId: fatherPersonId },
        );
        await tx.run(
          `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value)
           VALUES ('override-554', 'person', @personId, 'bio', 'Local custom bio')`,
          { personId: fatherPersonId },
        );
        await tx.run(
          `INSERT INTO favorite (db_id, person_id, why_interesting)
           VALUES (@dbId, @personId, 'Merged ancestor')`,
          { dbId, personId: fatherPersonId },
        );
      });

      expect(await run({}, { cacheMode: 'all' })).toMatchObject({ code: 0, requests: [] });

      const cachedTree = JSON.parse(await readFile(tree, 'utf8'));
      expect(cachedTree[fatherId].name).toBe('Surviving Father');
      expect(await store.queryOne('SELECT display_name FROM person WHERE person_id = @personId', { personId: fatherPersonId }))
        .toEqual({ display_name: 'Surviving Father' });
      expect(await store.queryOne('SELECT override_value FROM local_override WHERE entity_id = @personId', { personId: fatherPersonId }))
        .toEqual({ override_value: 'Local custom bio' });
      expect(await store.queryOne('SELECT why_interesting FROM favorite WHERE db_id = @dbId AND person_id = @personId', { dbId, personId: fatherPersonId }))
        .toEqual({ why_interesting: 'Merged ancestor' });
      expect(await store.queryAll(
        `SELECT external_id, confidence::float AS confidence FROM external_identity
         WHERE person_id = @personId AND source = 'familysearch' ORDER BY external_id`,
        { personId: fatherPersonId },
      )).toEqual([
        { external_id: fatherId, confidence: 0.5 },
        { external_id: survivingFatherId, confidence: 1 },
      ]);

      const refreshedResult = await run({
        [rootId]: initialResponses[rootId],
        [survivingFatherId]: { body: createFamilySearchResponse({
          id: survivingFatherId, name: 'Refreshed Surviving Father', parents: [grandparentId],
        }) },
        [grandparentId]: initialResponses[grandparentId],
        [motherId]: initialResponses[motherId],
      }, { cacheMode: 'none' });
      expect(refreshedResult.code, refreshedResult.stderr).toBe(0);
      expect(refreshedResult.requests).toContain(survivingFatherId);
      expect(refreshedResult.requests).not.toContain(fatherId);

      const refreshedTree = JSON.parse(await readFile(tree, 'utf8'));
      expect(refreshedTree[fatherId].name).toBe('Refreshed Surviving Father');
      expect(JSON.parse(await readFile(join(cache, `${survivingFatherId}.json`), 'utf8')).persons[0].display.name)
        .toBe('Refreshed Surviving Father');
      expect(JSON.parse(await readFile(join(cache, `${fatherId}.json`), 'utf8')).persons[0].display.name)
        .toBe('Stale Pre-Merge Father');
      expect(await store.queryOne('SELECT display_name FROM person WHERE person_id = @personId', { personId: fatherPersonId }))
        .toEqual({ display_name: 'Refreshed Surviving Father' });
    } finally {
      await store.closeDb();
    }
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

  it('updates the full tree within the cap and keeps saved people beyond it', async () => {
    await seedTree();
    const original = await expectTree(allIds);
    await rm(join(cache, `${grandparentId}.json`));

    const result = await run({
      [rootId]: initialResponses[rootId],
      [fatherId]: { body: createFamilySearchResponse({
        id: fatherId, name: 'Updated Father', parents: [grandparentId],
      }) },
      [motherId]: initialResponses[motherId],
    }, { max: 1 });
    expect(result).toMatchObject({ code: 0, requests: [rootId, fatherId, motherId] });

    const updated = await expectTree(allIds);
    expect(updated[fatherId].name).toBe('Updated Father');
    expect(updated[grandparentId]).toEqual(original[grandparentId]);
    expect(await readdir(join(directory, 'data'))).not.toContain(`db-${rootId}-1.json`);
  });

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
