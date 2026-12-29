import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPostgresService, postgresService } from '../../../server/src/db/postgres.service.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';
import { createPostgresSearch } from '../../../server/src/services/postgres-search.ts';
import { createLocalOverrideService } from '../../../server/src/services/local-override.service.ts';
import { createVerificationService } from '../../../server/src/services/verification.service.ts';
import { createDeathsService } from '../../../server/src/services/deaths.service.ts';
import { createAuditChecks } from '../../../server/src/services/audit-checks.ts';
import { createAuditPersistence } from '../../../server/src/services/audit-persistence.ts';
import { createAuditMutations } from '../../../server/src/services/audit-mutations.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { favoritesService } from '../../../server/src/services/favorites.service.ts';
import { sparseTreeService } from '../../../server/src/services/sparse-tree.service.ts';
import { pathService } from '../../../server/src/services/path.service.ts';
import { mapService } from '../../../server/src/services/map.service.ts';
import { integrityService } from '../../../server/src/services/integrity.service.ts';
import { ancestryUpdateService } from '../../../server/src/services/ancestry-update.service.ts';
import { aiDiscoveryService } from '../../../server/src/services/ai-discovery.service.ts';
import { parseYear } from '../../../server/src/utils/parseYear.ts';

vi.mock('../../../server/src/services/scraper.service.ts', () => ({ scraperService: { hasPhoto: () => false } }));
vi.mock('../../../server/src/services/augmentation.service.ts', () => ({ augmentationService: { getAugmentation: async () => null } }));
vi.mock('../../../server/src/utils/paths.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../../../server/src/utils/paths.ts')>(),
  DATA_DIR: 'unused-effective-data-fixture', ensureDir: () => {}, findLocalPhoto: () => null,
}));

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
describe.skipIf(!connectionString)('PostgreSQL effective person data', () => {
  const schema = `sparsetree_effective_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    store = createPostgresService({ pool });
    // Existing edits must be searchable as soon as the migration runs.
    await createPostgresService({ pool, migrations: [] }).initDb();
    await store.run(`
      INSERT INTO person (person_id, display_name) VALUES ('child', 'Joey'), ('father', 'Jon Smyth');
      INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES ('child', 'father', 'father');
      INSERT INTO external_identity (person_id, source, external_id) VALUES ('father', 'familysearch', 'FS-FATHER');
      INSERT INTO database_info (db_id, root_id) VALUES ('tree', 'child');
      INSERT INTO database_membership (db_id, person_id) SELECT 'tree', person_id FROM person;
      INSERT INTO vital_event (id, person_id, event_type, source, confidence, date_original, date_year, date_formal, place, place_id) VALUES
        (10, 'child', 'birth', 'a', 1, '1950', 1950, NULL, NULL, NULL),
        (11, 'father', 'birth', 'a', 0.1, '1795', 1795, NULL, 'Other', NULL),
        (12, 'father', 'birth', 'b', 1, '2 April 1980', 1980, '+1980-04-02', '', NULL),
        (13, 'father', 'birth', 'c', 1, '1901', 1901, NULL, 'Wrongville', 'old-id'),
        (14, 'father', 'death', 'b', 1, NULL, NULL, NULL, 'Last Town', NULL);
      INSERT INTO favorite (db_id, person_id) VALUES ('tree', 'father');
      INSERT INTO discovery_dismissed (db_id, person_id) VALUES ('tree', 'father');
      INSERT INTO place_geocode (place_text, lat, lng, geocode_status) VALUES
        ('rightville', 1, 1, 'resolved'), ('wrongville', 2, 2, 'resolved');
      INSERT INTO audit_run (run_id, db_id, root_person_id, config) VALUES ('run', 'tree', 'child', '{}');
      INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description)
        VALUES ('issue', 'run', 'father', 'missing_gender', 'info', 'Missing gender');
      INSERT INTO audit_change (change_id, issue_id, person_id, table_name, field)
        VALUES ('fix', 'issue', 'father', 'person', 'gender');
      INSERT INTO claim (claim_id, person_id, predicate, value_text) VALUES
        ('cause', 'father', 'causeOfDeath', 'fever'), ('job', 'father', 'occupation', 'Farmer');
      INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value) VALUES
        ('job-edit', 'claim', 'job', 'value_text', 'Gardener'), ('old-name', 'person', 'father', 'name', 'Imported Name');
    `);
    await store.initDb();
    for (const key of ['queryAll', 'queryOne', 'run', 'transaction'] as const) {
      vi.spyOn(postgresService, key).mockImplementation(store[key] as never);
    }
    const reads = createPostgresDatabase(store);
    vi.spyOn(databaseService, 'resolveDbId').mockImplementation(reads.resolveDbId);
    vi.spyOn(databaseService, 'getDatabaseInfo').mockImplementation(reads.getDatabaseInfo);
    vi.spyOn(databaseService, 'isPostgresEnabled').mockResolvedValue(true);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  it('matches parseYear for formal, BC, day-first, partial and invalid dates', async () => {
    const dates = [null, '', '  ?', '44 B.C.', '100 bc', '7 BC', '31 July 1979', '7/4/1776', '12 March 1820',
      '1979-07-31', '-0500-01', '+1523', '79', ' -7 ', '  123 ', '12345', 'year1900', 'circa 1801', 'unknown'];
    const rows = await store.queryAll<{ year: number | null }>(
      'SELECT sparsetree_year(d) AS year FROM unnest(@dates::text[]) WITH ORDINALITY AS dates(d, i) ORDER BY i', { dates });
    expect(rows.map(row => row.year)).toEqual(dates.map(parseYear));
  });

  it('uses edits and restores provider fields consistently across services on revert', async () => {
    const db = createPostgresDatabase(store);
    const search = createPostgresSearch(store, db);
    const edits = createLocalOverrideService(store);
    const audit = createAuditPersistence(store);
    const auditChanges = createAuditMutations(store, audit.dbKey);
    expect((await search.search('tree', { q: 'Imported Name' })).total).toBe(1);
    expect((await search.search('tree', { q: 'Gardener' })).total).toBe(1);
    await edits.setOverride('person', 'father', 'display_name', 'John Smith', 'Jon Smyth');
    await edits.setOverride('vital_event', '11', 'birth_date', '3 April 1920', '1795');
    await edits.setOverride('vital_event', '12', 'place', 'Rightville', null);
    const provider = { name: 'Jon Smyth', date: '2 April 1980', place: 'Wrongville', year: 1980, day: 2, job: 'Farmer' };
    const corrected = { name: 'John Smith', date: '3 April 1920', place: 'Rightville', year: 1920, day: 3, job: 'Gardener' };

    async function check(current: typeof provider, previous: typeof provider) {
      const { name, date, place, year, day, job } = current;
      const summary = { name, lifespan: `${year}-` };
      const person = await db.getPerson('tree', 'father');
      expect(person).toMatchObject({ ...summary, birth: { date, place }, occupations: [job] });
      expect(person?.birth?.dateFormal).toBe(day === 3 ? undefined : '+1980-04-02');
      expect(person?.birth?.placeId).toBe(day === 3 ? undefined : 'old-id');
      expect((await search.search('tree', { q: name, occupation: job, location: place })).results).toMatchObject([summary]);
      for (const params of [{ q: previous.name }, { location: previous.place }, { q: previous.job }]) {
        expect((await search.search('tree', params)).total).toBe(0);
      }
      expect((await search.search('tree', { birthBefore: '1930' })).total).toBe(year < 1930 ? 1 : 0);
      expect((await search.search('tree', { birthBefore: '1930', location: 'Last Town' })).total).toBe(year < 1930 ? 1 : 0);
      expect(await search.quickSearch('tree', name)).toMatchObject([{ displayName: name, birthYear: year }]);
      expect((await favoritesService.listDbFavorites('tree')).favorites).toMatchObject([summary]);
      expect((await sparseTreeService.getSparseTree('tree')).root.children).toMatchObject([summary]);
      expect((await pathService.findPath('tree', 'child', 'father', 'shortest')).path[1]).toMatchObject(summary);
      expect((await createDeathsService(store).listDeaths({ dbId: 'tree' })).items).toMatchObject([{ displayName: name, birthYear: year }]);
      expect((await createVerificationService(store).next('tree'))?.relatives).toMatchObject([{ name }]);
      expect((await mapService.getSparseTreeMapData('tree')).persons).toMatchObject([{ name, birthPlace: place, birthYear: year }]);
      expect(await db.getOnThisDay('tree', 4, day)).toMatchObject([{ displayName: name, place, year }]);
      expect(await db.getOnThisDay('tree', 4, previous.day)).toEqual([]);
      expect((await db.getTreeStats('tree')).birthPlaces).toEqual([{ place, count: 1 }]);
      expect(await integrityService.getProviderCoverageGaps('tree')).toMatchObject([{ displayName: name }]);
      expect(await ancestryUpdateService.validateRoot('tree', 'father')).toMatchObject({ personName: name });
      expect(await aiDiscoveryService.getDismissedCandidates('tree')).toMatchObject([{ name }]);
      expect(await audit.getIssues('tree')).toMatchObject([{ personName: name }]);
      expect(await auditChanges.getChanges('tree')).toMatchObject([{ personName: name }]);
      const result = await createAuditChecks(store).auditPerson('run', 'tree', 'child', ['parent_age_conflict'], new Set());
      expect(result.issues).toHaveLength(year > 1950 ? 1 : 0);
    }
    expect((await db.createRoot('father')).rootName).toBe(corrected.name);
    await check(corrected, provider);
    await edits.removeOverride('person', 'father', 'display_name');
    await edits.removeOverride('vital_event', '11', 'birth_date');
    await edits.removeOverride('vital_event', '12', 'place');
    await edits.removeOverride('claim', 'job', 'value_text');
    expect((await db.getDatabaseInfo('father')).rootName).toBe(provider.name);
    await check(provider, corrected);
  });

  it('resolves competing edits across event IDs by timestamp and then override ID, including clears', async () => {
    await store.run(`
      INSERT INTO vital_event (id, person_id, event_type, source, confidence, date_year, place)
        VALUES (15, 'child', 'death', 'a', 0.1, 1985, 'Other Town'), (16, 'child', 'death', 'b', 1, 2010, 'Town');
      INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value, updated_at) VALUES
        ('death-place', 'vital_event', '16', 'place', 'New Town', '2020-01-01'),
        ('z-date', 'vital_event', '16', 'date', '1990', '2020-01-01'),
        ('a-date', 'vital_event', '16', 'death_date', NULL, '2020-01-01');
      INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value, updated_at)
        VALUES ('late-clear', 'vital_event', '15', 'death_date', NULL, '2021-01-01');
    `);
    const death = () => store.queryOne("SELECT date_year, place FROM vital_event_effective WHERE person_id = 'child' AND event_type = 'death'");
    expect(await death()).toEqual({ date_year: null, place: 'New Town' });
    await store.run("DELETE FROM local_override WHERE override_id = 'late-clear'");
    expect(await death()).toEqual({ date_year: 1990, place: 'New Town' });
  });
});
