import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { purge } from '../../../server/src/lib/purge.ts';
import { createBlobService } from '../../../server/src/services/blob.service.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const PERSON = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const OTHER = '01BX5ZZKBKACTAV9WEVGEMMVRZ';
const ROOT = '01CX5ZZKBKACTAV9WEVGEMMVRZ';
const FS_ID = 'KWZJ-VKB';
const ANCESTRY_ID = '999000111';

describePostgres('PostgreSQL person erasure', () => {
  const schema = `sparsetree_purge_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let dataDir: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
  });
  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end(); }
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  const put = async (file: string) => {
    await mkdir(path.dirname(path.join(dataDir, file)), { recursive: true });
    await writeFile(path.join(dataDir, file), '{}');
  };
  const has = (file: string) => existsSync(path.join(dataDir, file));
  const files = [
    `provider-cache/familysearch/${FS_ID}.json`, `provider-cache/ancestry/${ANCESTRY_ID}.json`, `augment/${PERSON}.json`,
    `favorites/${ROOT}/${PERSON}.json`, `photos/${PERSON}-ancestry.jpg`, `pruned/${FS_ID}.json`,
  ];

  /** Every row of every table, as text. */
  const dump = async () => {
    const tables = await store.queryAll<{ tablename: string }>(
      'SELECT tablename FROM pg_tables WHERE schemaname = @schema ORDER BY tablename', { schema });
    const contents = await Promise.all(tables.map(async ({ tablename }) => {
      const rows = await store.queryAll<{ row: string }>(`SELECT t::text AS row FROM ${tablename} t ORDER BY 1`);
      return rows.map(({ row }) => `${tablename}: ${row}`);
    }));
    return contents.flat().join('\n');
  };

  let shared: string;
  let own: string;
  let blobPaths: Record<string, string>;

  beforeEach(async () => {
    await store.run('TRUNCATE person, local_override, source_citation, sync_log, audit_run, audit_change, database_info, blob CASCADE');
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'sparsetree-purge-pg-'));
    for (const file of files) await put(file);

    for (const [id, name] of [[PERSON, 'Erased Relative'], [OTHER, 'Kept Relative'], [ROOT, 'Tree Root']]) {
      await store.run('INSERT INTO person (person_id, display_name) VALUES (@id, @name)', { id, name });
    }
    const sql = async (text: string) => store.run(text, { person: PERSON, other: OTHER, root: ROOT, fsId: FS_ID, ancestryId: ANCESTRY_ID });
    await sql(`INSERT INTO external_identity (person_id, source, external_id)
      VALUES (@person, 'familysearch', @fsId), (@person, 'ancestry', @ancestryId)`);
    await sql(`INSERT INTO database_info (db_id, root_id, person_count) VALUES (@root, @root, 3)`);
    await sql(`INSERT INTO database_membership (db_id, person_id) VALUES (@root, @person), (@root, @other), (@root, @root)`);
    await sql(`INSERT INTO parent_edge (child_id, parent_id) VALUES (@root, @person)`);
    await sql(`INSERT INTO spouse_edge (person1_id, person2_id) VALUES (@person, @other)`);
    await sql(`INSERT INTO claim (claim_id, person_id, predicate, value_text) VALUES ('claim-1', @person, 'alias', 'Nickname')`);
    await sql(`INSERT INTO life_event (event_id, person_id, event_type, source) VALUES ('event-1', @person, 'birth', 'local')`);
    await sql(`INSERT INTO vital_event (person_id, event_type) VALUES (@person, 'birth')`);
    await sql(`INSERT INTO note (note_id, person_id, note_type, content, source) VALUES ('note-1', @person, 'bio', 'text', 'local')`);
    await sql(`INSERT INTO local_override (override_id, entity_type, entity_id, field_name)
      SELECT 'o-person', 'person', @person, 'name' UNION ALL SELECT 'o-claim', 'claim', 'claim-1', 'value_text'
      UNION ALL SELECT 'o-life', 'life_event', 'event-1', 'place'
      UNION ALL SELECT 'o-vital', 'vital_event', id::text, 'place' FROM vital_event
      UNION ALL SELECT 'o-kept', 'person', @other, 'name'`);
    await sql(`INSERT INTO source_citation (citation_id, entity_type, entity_id) VALUES ('cite-1', 'life_event', 'event-1')`);
    await sql(`INSERT INTO sync_log (entity_type, entity_id, provider, sync_type, status)
      VALUES ('person', @person, 'familysearch', 'full', 'ok')`);
    await sql(`INSERT INTO favorite (db_id, person_id) VALUES (@root, @person)`);
    await sql(`INSERT INTO discovery_dismissed (db_id, person_id) VALUES (@root, @person)`);
    await sql(`INSERT INTO review_decision (decision_id, db_id, subject_type, person_id, parent_id, decision)
      VALUES ('review-1', @root, 'parent_edge', @root, @person, 'confirmed')`);
    await sql(`INSERT INTO audit_run (run_id, db_id, root_person_id, config, cursor) VALUES ('run-1', @root, @root, '{}',
      jsonb_build_object('currentGeneration', 1, 'pendingPersonIds', jsonb_build_array(@person::text, @other::text),
        'checkedPersonIds', jsonb_build_array(@person::text)))`);
    await sql(`INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description)
      VALUES ('issue-1', 'run-1', @person, 'placeholder_name', 'info', 'own'),
             ('issue-2', 'run-1', @other, 'duplicate_suspect', 'warning', 'may duplicate ' || @person),
             ('issue-3', 'run-1', @other, 'placeholder_name', 'info', 'kept issue')`);
    await sql(`INSERT INTO audit_change (change_id, person_id, table_name, field) VALUES ('change-1', @person, 'person', 'gender')`);

    const blobs = createBlobService({ store, dataDir });
    const ownBlob = await blobs.storeBlob(Buffer.from('own photo'), { mimeType: 'image/jpeg' });
    const sharedBlob = await blobs.storeBlob(Buffer.from('shared photo'), { mimeType: 'image/jpeg' });
    own = ownBlob.hash;
    shared = sharedBlob.hash;
    blobPaths = { [own]: ownBlob.path, [shared]: sharedBlob.path };
    await blobs.createMedia(PERSON, own, 'ancestry');
    await blobs.createMedia(PERSON, shared, 'ancestry');
    await blobs.createMedia(OTHER, shared, 'ancestry');
  });

  const run = (options: { ids?: string[]; erase?: boolean; dryRun?: boolean } = {}) =>
    purge({ ids: [FS_ID], erase: true, store, dataDir, ...options });

  it.each([FS_ID, ANCESTRY_ID, PERSON])('erases the person from every table and folder given %s', async id => {
    const result = await run({ ids: [id] });
    expect(result.rows).toMatchObject({ person: 1, local_override: 4, source_citation: 1, sync_log: 1, audit_issue: 2 });

    const after = await dump();
    for (const gone of [PERSON, FS_ID, ANCESTRY_ID, 'Erased Relative', 'claim-1', 'event-1', 'note-1', own]) {
      expect(after).not.toContain(gone);
    }
    for (const kept of [OTHER, 'o-kept', 'issue-3', 'run-1', shared]) expect(after).toContain(kept);
    expect((await store.queryOne('SELECT person_count FROM database_info'))?.person_count).toBe(2);
    for (const file of files) expect(has(file), file).toBe(false);
    expect(has(blobPaths[own])).toBe(false);
    expect(has(blobPaths[shared])).toBe(true);
  });

  it('changes nothing on a dry run', async () => {
    const before = await dump();
    const result = await run({ dryRun: true });
    expect(result.rows).toMatchObject({ person: 1, claim: 1, media: 2, local_override: 4 });
    expect(result.photos).toBe(2);
    expect(result.files).toEqual([...files].sort());
    expect(await dump()).toBe(before);
    for (const file of [...files, ...Object.values(blobPaths)]) expect(has(file), file).toBe(true);
  });

  it('leaves PostgreSQL and personal files alone without --erase', async () => {
    const before = await dump();
    await run({ erase: false });
    expect(await dump()).toBe(before);
    expect(has(`provider-cache/familysearch/${FS_ID}.json`)).toBe(false);
    expect(has(`augment/${PERSON}.json`)).toBe(true);
  });

  it('refuses a tree root, also in a batch, and changes nothing', async () => {
    const before = await dump();
    await expect(run({ ids: [FS_ID, ROOT] })).rejects.toThrow('Remove that root first');
    expect(await dump()).toBe(before);
    for (const file of files) expect(has(file), file).toBe(true);
  });

  it('refuses an ID that two people share', async () => {
    await store.run(`INSERT INTO external_identity (person_id, source, external_id) VALUES (@id, 'wikitree', @fsId)`,
      { id: OTHER, fsId: FS_ID });
    await expect(run()).rejects.toThrow('more than one person');
    expect(has(`provider-cache/familysearch/${FS_ID}.json`)).toBe(true);
  });

  it("keeps another person's cache filed under the same provider ID", async () => {
    await store.run(`INSERT INTO external_identity (person_id, source, external_id) VALUES (@id, 'wikitree', @ancestryId)`,
      { id: OTHER, ancestryId: ANCESTRY_ID });
    await put(`provider-cache/wikitree/${ANCESTRY_ID}.json`);
    await run();
    expect(has(`provider-cache/wikitree/${ANCESTRY_ID}.json`)).toBe(true);
    expect(has(`provider-cache/ancestry/${ANCESTRY_ID}.json`)).toBe(false);
  });

  it('removes an imported GEDCOM tree file that holds the person', async () => {
    await store.run(`INSERT INTO external_identity (person_id, source, external_id) VALUES (@id, 'gedcom', 'my-tree:7')`,
      { id: PERSON });
    await writeFile(path.join(dataDir, 'db-my-tree.json'), JSON.stringify({ 7: {}, 8: {} }));
    await writeFile(path.join(dataDir, 'db-other.json'), JSON.stringify({ 7: {} }));
    await run();
    expect(has('db-my-tree.json')).toBe(false);
    expect(has('db-other.json')).toBe(true);
  });

  it('stops before deleting anything when PostgreSQL is unavailable', async () => {
    const down = createPostgresService({ connectionString: 'postgresql://nobody@127.0.0.1:1/none' });
    await expect(purge({ ids: [FS_ID], erase: true, store: down, dataDir })).rejects.toThrow();
    for (const file of files) expect(has(file), file).toBe(true);
    await down.closeDb();
  });
});
