import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { importPostgresLocalData, LOCAL_DATA_IMPORT_MIGRATION } from '../../../server/src/lib/postgres-local-data-import.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const hash = 'a'.repeat(64);
const legacySchema = `
  CREATE TABLE person (person_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, birth_name TEXT, gender TEXT, living INTEGER DEFAULT 0,
    bio TEXT, is_unusual_death INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT);
  CREATE TABLE external_identity (person_id TEXT, source TEXT, external_id TEXT, url TEXT, confidence REAL, last_seen_at TEXT);
  CREATE TABLE database_info (db_id TEXT, root_id TEXT, root_name TEXT, source_provider TEXT, max_generations INTEGER,
    person_count INTEGER, is_sample INTEGER, created_at TEXT, updated_at TEXT);
  CREATE TABLE database_membership (db_id TEXT, person_id TEXT, is_root INTEGER, generation INTEGER);
  CREATE TABLE vital_event (id INTEGER PRIMARY KEY, person_id TEXT, event_type TEXT, date_original TEXT, date_formal TEXT, date_year INTEGER, place TEXT, place_id TEXT, source TEXT, confidence REAL);
  CREATE TABLE claim (claim_id TEXT PRIMARY KEY, person_id TEXT, predicate TEXT, value_text TEXT, value_date TEXT, source TEXT, confidence REAL, created_at TEXT DEFAULT '2000-01-01 12:00:00');
  CREATE TABLE favorite (db_id TEXT, person_id TEXT, why_interesting TEXT, tags TEXT, added_at TEXT);
  CREATE TABLE discovery_dismissed (db_id TEXT, person_id TEXT, ai_reason TEXT, ai_tags TEXT, dismissed_at TEXT);
  CREATE TABLE blob (blob_hash TEXT, path TEXT, mime_type TEXT, size_bytes INTEGER, width INTEGER, height INTEGER, created_at TEXT);
  CREATE TABLE media (media_id TEXT, person_id TEXT, blob_hash TEXT, source TEXT, source_url TEXT, is_primary INTEGER, caption TEXT, created_at TEXT DEFAULT '2000-01-01 12:00:00');
  CREATE TABLE description (person_id TEXT, text TEXT, source TEXT, language TEXT DEFAULT 'en', created_at TEXT DEFAULT '2000-01-01 12:00:00');
  CREATE TABLE provider_mapping (person_id TEXT, provider TEXT, account_id TEXT, match_method TEXT, match_confidence REAL DEFAULT 1.0, created_at TEXT DEFAULT '2000-01-01 12:00:00');
  CREATE TABLE place_geocode (place_text TEXT, lat REAL, lng REAL, display_name TEXT, geocode_status TEXT DEFAULT 'pending', geocoded_at TEXT, source TEXT DEFAULT 'nominatim');
  CREATE TABLE parent_edge (child_id TEXT, parent_id TEXT, parent_role TEXT, source TEXT);
  CREATE TABLE spouse_edge (person1_id TEXT, person2_id TEXT, source TEXT);
`;

function runLegacySql(filename: string, sql: string): void {
  const result = spawnSync('python3', [
    '-c',
    'import sqlite3, sys; db=sqlite3.connect(sys.argv[1]); db.executescript(sys.argv[2]); db.close()',
    filename,
    sql,
  ], { encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(result.stderr || 'Python SQLite fixture setup failed.');
}

function seedLegacy(filename: string): void {
  runLegacySql(filename, `${legacySchema}
    CREATE TABLE local_override (override_id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, field_name TEXT,
      original_value TEXT, override_value TEXT, reason TEXT, source TEXT DEFAULT 'local',
      created_at TEXT DEFAULT '2000-01-01 12:00:00', updated_at TEXT DEFAULT '2000-01-01 12:00:00');
    CREATE TABLE unusual_death_keyword (keyword TEXT PRIMARY KEY, created_at TEXT DEFAULT '2000-01-01 12:00:00');
    INSERT INTO person(person_id, display_name, is_unusual_death) VALUES
      ('old-root', 'Root', 1), ('old-person', 'Person', 0), ('old-other', 'Other', 0), ('same-id', 'Same ID', 0);
    INSERT INTO external_identity(person_id, source, external_id) VALUES
      ('old-root', 'familysearch', 'ROOT'), ('old-person', 'familysearch', 'PERSON'), ('old-other', 'familysearch', 'OTHER');
    INSERT INTO database_info(db_id, root_id, source_provider) VALUES ('old-db', 'old-root', 'familysearch');
    INSERT INTO vital_event(id, person_id, event_type, date_original, place, source) VALUES
      (41, 'old-person', 'birth', '1900', 'Provider place', 'familysearch'),
      (42, 'old-other', 'death', '1970', 'Local place', 'local');
    INSERT INTO claim(claim_id, person_id, predicate, value_text, source) VALUES
      ('old-provider', 'old-person', 'occupation', 'Painter', 'familysearch'),
      ('old-local', 'old-person', 'occupation', 'Researcher', 'local'),
      ('old-missing-provider', 'old-person', 'alias', 'Old provider alias', 'familysearch');
    INSERT INTO local_override(override_id, entity_type, entity_id, field_name, override_value) VALUES
      ('override-person', 'person', 'old-person', 'display_name', 'Research name'),
      ('override-event', 'vital_event', '41', 'place', 'Corrected place'),
      ('override-claim', 'claim', 'old-provider', 'value_text', 'Writer'),
      ('override-missing', 'claim', 'old-missing-provider', 'value_text', 'Corrected alias'),
      ('override-face', 'person', 'old-person', 'photo_face', '{"x":0.2,"y":0.3}'),
      ('override-same-id', 'person', 'same-id', 'bio', 'Local biography');
    INSERT INTO favorite(db_id, person_id, why_interesting, tags, added_at)
      VALUES ('old-db', 'old-person', 'Legacy favorite', '["artist"]', '2000-01-01 12:00:00');
    INSERT INTO discovery_dismissed(db_id, person_id, ai_reason, ai_tags, dismissed_at)
      VALUES ('old-db', 'old-other', 'Legacy dismissal', '["reviewed"]', '2000-01-01 12:00:00');
    INSERT INTO blob(blob_hash, path, mime_type, size_bytes, width, height, created_at)
      VALUES ('${hash}', 'blobs/aa/${hash}.jpg', 'image/jpeg', 9, 20, 30, '2000-01-01 12:00:00');
    INSERT INTO media(media_id, person_id, blob_hash, source, is_primary, caption)
      VALUES ('old-media', 'old-person', '${hash}', 'local', 1, 'Legacy portrait');
    INSERT INTO description(person_id, text, source) VALUES ('old-person', 'Research description', 'custom');
    INSERT INTO provider_mapping(person_id, provider, account_id, match_method)
      VALUES ('old-person', 'ancestry', 'provider-account', 'manual');
    INSERT INTO parent_edge(child_id, parent_id, parent_role, source) VALUES ('old-person', 'old-other', 'father', 'local');
    INSERT INTO spouse_edge(person1_id, person2_id, source) VALUES ('old-root', 'old-other', 'local');
    INSERT INTO unusual_death_keyword(keyword) VALUES ('fixture asteroid');
    INSERT INTO place_geocode(place_text, lat, lng, display_name, geocode_status, geocoded_at)
      VALUES ('Fixture place', 1.25, 2.5, 'Resolved fixture place', 'resolved', '2000-01-01 12:00:00');
  `);
}

describePostgres('explicit SQLite local-data import into PostgreSQL', () => {
  const schema = `sparsetree_local_import_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let directory: string;
  let filename: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, connectionTimeoutMillis: 2000 });
    pool.on('error', () => {});
    store = createPostgresService({ pool });
    await store.initDb();
    directory = await mkdtemp(path.join(os.tmpdir(), 'sparsetree-local-import-'));
    filename = path.join(directory, 'source.sqlite');
  });

  beforeEach(async () => {
    await rm(filename, { force: true });
    seedLegacy(filename);
    await store.run('TRUNCATE person, database_info, blob, place_geocode, unusual_death_keyword, local_override, migration CASCADE');
    await store.run(`INSERT INTO person(person_id, display_name) VALUES
      ('new-root', 'Root'), ('new-person', 'Person'), ('new-other', 'Other'), ('same-id', 'Same ID')`);
    await store.run(`INSERT INTO external_identity(person_id, source, external_id) VALUES
      ('new-root', 'familysearch', 'ROOT'), ('new-person', 'familysearch', 'PERSON'), ('new-other', 'familysearch', 'OTHER')`);
    await store.run("INSERT INTO database_info(db_id, root_id, source_provider) VALUES ('new-db', 'new-root', 'familysearch')");
    await store.run("INSERT INTO vital_event(person_id, event_type, date_original, place, source) VALUES ('new-person', 'birth', '1901', 'New provider place', 'familysearch')");
    await store.run("INSERT INTO claim(claim_id, person_id, predicate, value_text, source) VALUES ('new-provider', 'new-person', 'occupation', 'Painter', 'familysearch')");
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  const modifyLegacy = (sql: string) => {
    runLegacySql(filename, sql);
  };
  const assertRolledBack = async () => {
    expect(await store.queryOne('SELECT name FROM migration WHERE name = @name', { name: LOCAL_DATA_IMPORT_MIGRATION })).toBeUndefined();
    expect(await store.queryAll('SELECT * FROM local_override')).toEqual([]);
    expect(await store.queryAll('SELECT * FROM favorite')).toEqual([]);
    expect(await store.queryAll("SELECT * FROM claim WHERE source = 'local'")).toEqual([]);
    expect(await store.queryAll('SELECT * FROM blob')).toEqual([]);
  };

  it('maps identities and changed event/claim IDs while preserving all supported local metadata', async () => {
    const before = await readFile(filename);
    const result = await importPostgresLocalData(filename, { store });
    expect(result).toMatchObject({ alreadyApplied: false, dryRun: false, imported: { local_override: 6, claim: 2, favorite: 1, discovery_dismissed: 1, media: 1, unusual_death_flag: 1 } });
    expect(await readFile(filename)).toEqual(before);
    const birth = await store.queryOne<{ id: string }>("SELECT id::text FROM vital_event WHERE person_id = 'new-person' AND event_type = 'birth'");
    expect(birth?.id).not.toBe('41');
    expect(await store.queryAll('SELECT entity_type, entity_id, field_name, override_value FROM local_override')).toEqual(expect.arrayContaining([
      { entity_type: 'person', entity_id: 'new-person', field_name: 'display_name', override_value: 'Research name' },
      { entity_type: 'vital_event', entity_id: birth?.id, field_name: 'place', override_value: 'Corrected place' },
      { entity_type: 'claim', entity_id: 'new-provider', field_name: 'value_text', override_value: 'Writer' },
      { entity_type: 'claim', entity_id: 'old-missing-provider', field_name: 'value_text', override_value: 'Corrected alias' },
      { entity_type: 'person', entity_id: 'new-person', field_name: 'photo_face', override_value: '{"x":0.2,"y":0.3}' },
      { entity_type: 'person', entity_id: 'same-id', field_name: 'bio', override_value: 'Local biography' },
    ]));
    expect(await store.queryOne("SELECT person_id, source FROM claim WHERE claim_id = 'old-missing-provider'")).toEqual({ person_id: 'new-person', source: 'local' });
    expect(await store.queryOne('SELECT db_id, person_id, tags, added_at FROM favorite')).toEqual({ db_id: 'new-db', person_id: 'new-person', tags: ['artist'], added_at: new Date('2000-01-01T12:00:00Z') });
    expect(await store.queryOne('SELECT db_id, person_id, ai_tags FROM discovery_dismissed')).toEqual({ db_id: 'new-db', person_id: 'new-other', ai_tags: ['reviewed'] });
    expect(await store.queryOne('SELECT person_id, is_primary FROM media')).toEqual({ person_id: 'new-person', is_primary: true });
    expect(await store.queryOne('SELECT mime_type, size_bytes FROM blob')).toEqual({ mime_type: 'image/jpeg', size_bytes: '9' });
    expect(await store.queryOne('SELECT person_id, text FROM description')).toEqual({ person_id: 'new-person', text: 'Research description' });
    expect(await store.queryOne('SELECT person_id, account_id FROM provider_mapping')).toEqual({ person_id: 'new-person', account_id: 'provider-account' });
    expect(await store.queryOne('SELECT child_id, parent_id FROM parent_edge')).toEqual({ child_id: 'new-person', parent_id: 'new-other' });
    expect(await store.queryOne('SELECT person1_id, person2_id FROM spouse_edge')).toEqual({ person1_id: 'new-other', person2_id: 'new-root' });
    expect(await store.queryOne("SELECT is_unusual_death FROM person WHERE person_id = 'new-root'")).toEqual({ is_unusual_death: true });
    expect(await store.queryOne('SELECT keyword FROM unusual_death_keyword')).toEqual({ keyword: 'fixture asteroid' });
    expect(await store.queryOne('SELECT lat, lng FROM place_geocode')).toEqual({ lat: 1.25, lng: 2.5 });
  });

  it('imports non-FamilySearch identities, people, memberships, and relationships with their favorites', async () => {
    modifyLegacy(`INSERT INTO person(person_id, display_name, birth_name, gender, living, bio, is_unusual_death, created_at, updated_at)
        VALUES ('ancestry-parent', 'Recorded ancestor', 'Birth name', 'male', 1, 'Local biography', 1,
          '1999-01-01 12:00:00', '2000-01-01 12:00:00');
      INSERT INTO person(person_id, display_name) VALUES ('manual-spouse', 'Hand-added spouse'), ('standalone', 'Unlinked person');
      INSERT INTO external_identity(person_id, source, external_id, url, confidence, last_seen_at) VALUES
        ('old-person', 'ancestry', 'MATCHED', 'https://example.com/older', 0.5, '1999-01-01 12:00:00'),
        ('old-person', 'wikitree', 'Old-Family-2', 'https://example.com/wikitree', 0.8, '2000-01-01 12:00:00'),
        ('ancestry-parent', 'ancestry', 'PARENT', NULL, 1.0, NULL);
      INSERT INTO database_membership(db_id, person_id, is_root, generation) VALUES
        ('old-db', 'ancestry-parent', 0, 2), ('old-db', 'manual-spouse', 0, 1);
      INSERT INTO parent_edge(child_id, parent_id, parent_role, source) VALUES
        ('old-person', 'ancestry-parent', 'father', 'ancestry');
      INSERT INTO spouse_edge(person1_id, person2_id, source) VALUES ('old-person', 'manual-spouse', 'manual');
      INSERT INTO favorite(db_id, person_id, why_interesting, added_at)
        VALUES ('old-db', 'ancestry-parent', 'Ancestor from Ancestry', '2000-01-01 12:00:00');`);
    await store.run(`INSERT INTO external_identity(person_id, source, external_id, url, confidence)
        VALUES ('new-person', 'ancestry', 'MATCHED', 'https://example.com/newer', 0.9);
      INSERT INTO database_membership(db_id, person_id, is_root, generation) VALUES ('new-db', 'new-root', TRUE, 0);`);

    const counts = { person: 3, external_identity: 2, database_membership: 2, parent_edge: 2, spouse_edge: 2, favorite: 2 };
    expect(await importPostgresLocalData(filename, { store, dryRun: true })).toMatchObject({ imported: counts });
    expect(await store.queryAll("SELECT person_id FROM person WHERE person_id IN ('ancestry-parent', 'manual-spouse', 'standalone')")).toEqual([]);
    expect(await store.queryAll("SELECT external_id FROM external_identity WHERE external_id IN ('PARENT', 'Old-Family-2')")).toEqual([]);
    expect(await importPostgresLocalData(filename, { store })).toMatchObject({ imported: counts, preserved: { external_identity: 1 } });
    expect(await store.queryAll(`SELECT person_id, source, external_id, url, confidence, last_seen_at FROM external_identity
      WHERE source <> 'familysearch' ORDER BY source, external_id`)).toEqual([
      { person_id: 'new-person', source: 'ancestry', external_id: 'MATCHED', url: 'https://example.com/newer', confidence: 0.9, last_seen_at: null },
      { person_id: 'ancestry-parent', source: 'ancestry', external_id: 'PARENT', url: null, confidence: 1, last_seen_at: null },
      { person_id: 'new-person', source: 'wikitree', external_id: 'Old-Family-2', url: 'https://example.com/wikitree', confidence: 0.8, last_seen_at: new Date('2000-01-01T12:00:00Z') },
    ]);
    expect(await store.queryOne("SELECT * FROM person WHERE person_id = 'ancestry-parent'")).toMatchObject({
      display_name: 'Recorded ancestor', birth_name: 'Birth name', gender: 'male', living: true, bio: 'Local biography',
      is_unusual_death: true, created_at: new Date('1999-01-01T12:00:00Z'), updated_at: new Date('2000-01-01T12:00:00Z'),
    });
    expect(await store.queryOne("SELECT display_name FROM person WHERE person_id = 'standalone'")).toEqual({ display_name: 'Unlinked person' });
    expect(await store.queryAll('SELECT db_id, person_id, is_root, generation FROM database_membership ORDER BY person_id')).toEqual([
      { db_id: 'new-db', person_id: 'ancestry-parent', is_root: false, generation: 2 },
      { db_id: 'new-db', person_id: 'manual-spouse', is_root: false, generation: 1 },
      { db_id: 'new-db', person_id: 'new-root', is_root: true, generation: 0 },
    ]);
    expect(await store.queryOne("SELECT person_count FROM database_info WHERE db_id = 'new-db'")).toEqual({ person_count: 3 });
    expect(await store.queryOne("SELECT child_id, parent_id, parent_role FROM parent_edge WHERE source = 'ancestry'"))
      .toEqual({ child_id: 'new-person', parent_id: 'ancestry-parent', parent_role: 'father' });
    expect(await store.queryOne("SELECT person1_id, person2_id FROM spouse_edge WHERE source = 'manual'"))
      .toEqual({ person1_id: 'manual-spouse', person2_id: 'new-person' });
    expect(await store.queryOne("SELECT db_id, why_interesting FROM favorite WHERE person_id = 'ancestry-parent'"))
      .toEqual({ db_id: 'new-db', why_interesting: 'Ancestor from Ancestry' });
  });

  it('restores a tree rooted in a legacy-only person with both local and rebuilt members', async () => {
    modifyLegacy(`INSERT INTO person(person_id, display_name) VALUES ('manual-root', 'Hand-added root');
      INSERT INTO database_info(db_id, root_id, root_name, max_generations, person_count, is_sample)
        VALUES ('manual-tree', 'manual-root', 'Hand-added root', 5, 17, 0);
      INSERT INTO database_membership(db_id, person_id, is_root, generation) VALUES
        ('manual-tree', 'old-person', 0, 1), ('manual-tree', 'manual-root', 1, 0);`);

    expect(await importPostgresLocalData(filename, { store })).toMatchObject({
      imported: { person: 1, database_info: 1, database_membership: 2 },
    });
    expect(await store.queryOne("SELECT root_id, root_name, person_count, max_generations FROM database_info WHERE db_id = 'manual-tree'"))
      .toEqual({ root_id: 'manual-root', root_name: 'Hand-added root', person_count: 2, max_generations: 5 });
    expect(await store.queryAll("SELECT person_id, is_root, generation FROM database_membership WHERE db_id = 'manual-tree' ORDER BY person_id"))
      .toEqual([{ person_id: 'manual-root', is_root: true, generation: 0 }, { person_id: 'new-person', is_root: false, generation: 1 }]);
  });

  it('imports a snapshot with over 128 MiB of unused provider facts', async () => {
    // ASCII padding alone exceeds the old JSON output limit. SQLite builds the
    // fixture without allocating a large string in the test process.
    modifyLegacy(`WITH RECURSIVE sequence(n) AS (
        VALUES (1) UNION ALL SELECT n + 1 FROM sequence WHERE n < 129
      )
      INSERT INTO claim(claim_id, person_id, predicate, value_text, source)
      SELECT 'unused-' || n, 'old-person', 'bio', printf('%1048576s', 'x'), 'familysearch' FROM sequence;
      UPDATE person SET bio = printf('%65536s', 'x') WHERE person_id = 'old-person';
      INSERT INTO vital_event(id, person_id, event_type, source) VALUES (99, 'old-other', 'burial', 'familysearch');
      INSERT INTO parent_edge(child_id, parent_id, source) VALUES ('old-root', 'old-other', 'familysearch');
      INSERT INTO spouse_edge(person1_id, person2_id, source) VALUES ('old-person', 'old-other', 'familysearch');`);
    const exporter = path.resolve(import.meta.dirname, '../../../scripts/export-legacy-local-data.py');
    const output = spawnSync('python3', [exporter, filename], { encoding: 'utf8', maxBuffer: 64 * 1024 });
    expect(output.error ?? output.stderr).toBe('');
    expect(output.status).toBe(0);
    expect(JSON.parse(output.stdout)).toMatchObject({
      vital_event: [{ id: 41 }, { id: 42 }],
      claim: [{ claim_id: 'old-provider' }, { claim_id: 'old-local' }, { claim_id: 'old-missing-provider' }],
      parent_edge: [{ source: 'local' }],
      spouse_edge: [{ source: 'local' }],
    });

    const result = await importPostgresLocalData(filename, { store });
    expect(result.skipped).toEqual([]);
    expect(result.imported).toMatchObject({ local_override: 6, favorite: 1, discovery_dismissed: 1 });
  }, 20_000);

  it('names the cause when the legacy snapshot is missing or damaged', async () => {
    const missing = path.join(directory, 'missing.sqlite');
    await expect(importPostgresLocalData(missing, { store })).rejects.toThrow(/No such file.*missing\.sqlite/);
    await writeFile(filename, 'This file is not SQLite.'.repeat(10));
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('file is not a database');
    await assertRolledBack();
  });

  it('gives an installation hint when python3 cannot be found', async () => {
    vi.stubEnv('PATH', directory);
    try {
      await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('Could not find python3. Install Python 3');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps PostgreSQL conflicts and the existing primary photo', async () => {
    await store.run(`INSERT INTO local_override(override_id, entity_type, entity_id, field_name, override_value)
      VALUES ('new-override', 'person', 'new-person', 'display_name', 'Newer name');
      INSERT INTO favorite(db_id, person_id, why_interesting, tags) VALUES ('new-db', 'new-person', 'Newer favorite', '["new"]');
      INSERT INTO claim(claim_id, person_id, predicate, value_text, source) VALUES ('old-local', 'new-person', 'occupation', 'Newer claim', 'local');
      INSERT INTO media(media_id, person_id, source, is_primary) VALUES ('new-media', 'new-person', 'local', TRUE);
      INSERT INTO place_geocode(place_text, lat, lng, geocode_status) VALUES ('Fixture place', 8, 9, 'resolved');`);
    const result = await importPostgresLocalData(filename, { store });
    expect(result.preserved).toMatchObject({ favorite: 1, local_override: 1, claim: 2, place_geocode: 1 });
    expect(await store.queryOne("SELECT override_value FROM local_override WHERE override_id = 'new-override'")).toEqual({ override_value: 'Newer name' });
    expect(await store.queryOne('SELECT why_interesting, tags FROM favorite')).toEqual({ why_interesting: 'Newer favorite', tags: ['new'] });
    expect(await store.queryOne("SELECT value_text FROM claim WHERE claim_id = 'old-local'")).toEqual({ value_text: 'Newer claim' });
    expect(await store.queryAll('SELECT media_id FROM media WHERE is_primary = TRUE')).toEqual([{ media_id: 'new-media' }]);
    expect(await store.queryOne('SELECT lat, lng FROM place_geocode')).toEqual({ lat: 8, lng: 9 });
  });

  it('keeps natural-key media metadata and primary selection when legacy media IDs differ', async () => {
    await store.run(`INSERT INTO blob(blob_hash, path, mime_type) VALUES ('${hash}', 'blobs/aa/${hash}.png', 'image/png');
      INSERT INTO media(media_id, person_id, blob_hash, source, is_primary, caption)
      VALUES ('same-natural-media', 'new-person', '${hash}', 'local', FALSE, 'Newer caption');
      INSERT INTO media(media_id, person_id, source, is_primary) VALUES ('new-primary', 'new-person', 'familysearch', TRUE);`);
    const result = await importPostgresLocalData(filename, { store });
    expect(result.preserved).toMatchObject({ blob: 1, media: 1 });
    expect(await store.queryAll('SELECT media_id, caption, is_primary FROM media ORDER BY media_id')).toEqual([
      { media_id: 'new-primary', caption: null, is_primary: true },
      { media_id: 'same-natural-media', caption: 'Newer caption', is_primary: false },
    ]);
    expect(await store.queryOne('SELECT mime_type FROM blob')).toEqual({ mime_type: 'image/png' });
  });

  it('preserves the chosen legacy primary when duplicate natural-key media already exist', async () => {
    modifyLegacy(`UPDATE media SET is_primary = 0 WHERE media_id = 'old-media';
      INSERT INTO media(media_id, person_id, blob_hash, source, is_primary, caption)
      VALUES ('legacy-primary', 'old-person', '${hash}', 'local', 1, 'Chosen portrait');`);
    await importPostgresLocalData(filename, { store });
    expect(await store.queryAll('SELECT media_id, caption, is_primary FROM media')).toEqual([
      { media_id: 'legacy-primary', caption: 'Chosen portrait', is_primary: true },
    ]);
  });

  it('does not replay completed imports or resurrect subsequently deleted user rows', async () => {
    await importPostgresLocalData(filename, { store });
    await store.run('DELETE FROM favorite; DELETE FROM local_override');
    expect(await importPostgresLocalData(filename, { store })).toEqual({ alreadyApplied: true, dryRun: false, imported: {}, preserved: {}, skipped: [] });
    expect(await store.queryAll('SELECT * FROM favorite')).toEqual([]);
    expect(await store.queryAll('SELECT * FROM local_override')).toEqual([]);
  });

  it('dry runs validate the full import and roll back every target row', async () => {
    const before = await readFile(filename);
    expect(await importPostgresLocalData(filename, { store, dryRun: true })).toMatchObject({ dryRun: true, imported: { local_override: 6, blob: 1, unusual_death_flag: 1 } });
    await assertRolledBack();
    expect(await readFile(filename)).toEqual(before);
    expect(await store.queryOne("SELECT is_unusual_death FROM person WHERE person_id = 'new-root'")).toEqual({ is_unusual_death: false });
  });

  it('reports missing event and claim edits while importing the remaining data, including dry runs', async () => {
    modifyLegacy(`DELETE FROM vital_event WHERE id = 41;
      DELETE FROM claim WHERE claim_id = 'old-missing-provider';`);
    const expected = [
      { type: 'vital_event', fieldName: 'place', value: 'Corrected place', oldRowNumber: '41' },
      { type: 'claim', fieldName: 'value_text', value: 'Corrected alias', oldRowNumber: 'old-missing-provider' },
    ];
    const dryRun = await importPostgresLocalData(filename, { store, dryRun: true });
    expect(dryRun.skipped).toEqual(expected);
    expect(dryRun.imported).toMatchObject({ favorite: 1, discovery_dismissed: 1, local_override: 4 });
    await assertRolledBack();

    const result = await importPostgresLocalData(filename, { store });
    expect(result.skipped).toEqual(expected);
    expect(result.imported).toMatchObject({ favorite: 1, discovery_dismissed: 1, local_override: 4 });
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM local_override')).toEqual({ count: 4 });
    expect(await store.queryOne('SELECT COUNT(*)::int AS count FROM favorite')).toEqual({ count: 1 });
  });

  it('skips unreferenced un-rebuilt FamilySearch people while importing rebuilt and non-FamilySearch data', async () => {
    modifyLegacy(`INSERT INTO person(person_id, display_name) VALUES ('removed-fs', 'Removed root ancestor'), ('standalone', 'Unlinked person');
      INSERT INTO external_identity(person_id, source, external_id) VALUES ('removed-fs', 'familysearch', 'REMOVED-ROOT');`);

    const result = await importPostgresLocalData(filename, { store });
    expect(result.imported).toMatchObject({ person: 1, local_override: 6, favorite: 1, discovery_dismissed: 1, media: 1 });
    expect(await store.queryOne("SELECT person_id FROM person WHERE person_id = 'removed-fs'")).toBeUndefined();
    expect(await store.queryOne("SELECT display_name FROM person WHERE person_id = 'standalone'")).toEqual({ display_name: 'Unlinked person' });
    expect(await store.queryOne('SELECT person_id FROM favorite')).toEqual({ person_id: 'new-person' });
  });

  it('aborts all writes when an un-rebuilt FamilySearch person is referenced by local data', async () => {
    const cases: Array<[string, string]> = [
      ['override', "INSERT INTO local_override(override_id, entity_type, entity_id, field_name, override_value) VALUES ('ov-removed', 'person', 'removed-fs', 'display_name', 'Edited');"],
      ['favorite', "INSERT INTO favorite(db_id, person_id, why_interesting) VALUES ('old-db', 'removed-fs', 'Saved');"],
      ['ancestry link', "INSERT INTO external_identity(person_id, source, external_id) VALUES ('removed-fs', 'ancestry', 'ANC-REMOVED');"],
      ['manual relationship', "INSERT INTO parent_edge(child_id, parent_id, parent_role, source) VALUES ('old-person', 'removed-fs', 'father', 'local');"],
      ['unusual-death flag', "UPDATE person SET is_unusual_death = 1 WHERE person_id = 'removed-fs';"],
    ];

    for (const [, referenceSql] of cases) {
      await rm(filename, { force: true });
      seedLegacy(filename);
      modifyLegacy(`INSERT INTO person(person_id, display_name) VALUES ('removed-fs', 'Removed root ancestor'), ('standalone', 'Unlinked person');
        INSERT INTO external_identity(person_id, source, external_id) VALUES ('removed-fs', 'familysearch', 'REMOVED-ROOT');
        ${referenceSql}`);

      await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('unmapped or ambiguous person');
      await assertRolledBack();
      expect(await store.queryOne("SELECT person_id FROM person WHERE person_id = 'standalone'")).toBeUndefined();
    }
  });

  it('aborts all writes when a FamilySearch person was not rebuilt, even with the same person ID', async () => {
    modifyLegacy(`INSERT INTO person(person_id, display_name) VALUES ('standalone', 'Unlinked person');
      INSERT INTO external_identity(person_id, source, external_id) VALUES ('same-id', 'familysearch', 'MISSING');`);
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('unmapped or ambiguous person');
    await assertRolledBack();
    expect(await store.queryOne("SELECT person_id FROM person WHERE person_id = 'standalone'")).toBeUndefined();
  });

  it('aborts when provider identities disagree about the target person', async () => {
    modifyLegacy("INSERT INTO external_identity(person_id, source, external_id) VALUES ('old-person', 'ancestry', 'conflicting')");
    await store.run("INSERT INTO external_identity(person_id, source, external_id) VALUES ('new-other', 'ancestry', 'conflicting')");
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('unmapped or ambiguous person');
    await assertRolledBack();
  });

  it('aborts rather than dropping unsupported override entities or unmapped databases', async () => {
    modifyLegacy("INSERT INTO local_override(override_id, entity_type, entity_id, field_name) VALUES ('bad', 'relationship', 'missing', 'role')");
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('unsupported or missing source entity');
    await assertRolledBack();
    modifyLegacy("DELETE FROM local_override WHERE override_id = 'bad'; UPDATE favorite SET db_id = 'missing-db'");
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('unmapped database root');
    await assertRolledBack();
  });

  it('rejects multiple source claims or vital events collapsing onto one target entity', async () => {
    modifyLegacy(`INSERT INTO claim(claim_id, person_id, predicate, value_text, source)
      VALUES ('duplicate-provider', 'old-person', 'occupation', 'Painter', 'familysearch');
      INSERT INTO local_override(override_id, entity_type, entity_id, field_name, override_value)
      VALUES ('duplicate-edit', 'claim', 'duplicate-provider', 'value_text', 'Different edit');`);
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('Multiple SQLite claims');
    await assertRolledBack();
    modifyLegacy(`DELETE FROM local_override WHERE override_id = 'duplicate-edit';
      UPDATE vital_event SET source = 'other-provider' WHERE id = 41;
      INSERT INTO vital_event(id, person_id, event_type, source) VALUES (99, 'old-person', 'birth', 'local');`);
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('Multiple SQLite vital events');
    await assertRolledBack();
  });

  it('rejects databases that would collapse distinct favorites into one target row', async () => {
    modifyLegacy(`INSERT INTO database_info(db_id, root_id, source_provider) VALUES ('second-old-db', 'old-root', 'familysearch');
      INSERT INTO favorite(db_id, person_id, why_interesting) VALUES ('second-old-db', 'old-person', 'Different favorite');`);
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('Multiple SQLite databases');
    await assertRolledBack();
  });

  it('rejects a legacy true manual flag when a changed PostgreSQL row may contain a newer clear', async () => {
    await store.run("UPDATE person SET display_name = 'Changed after creation' WHERE person_id = 'new-root'");
    await expect(importPostgresLocalData(filename, { store })).rejects.toThrow('manual unusual-death flag conflicts');
    await assertRolledBack();
    expect(await store.queryOne("SELECT is_unusual_death FROM person WHERE person_id = 'new-root'")).toEqual({ is_unusual_death: false });
  });
});
