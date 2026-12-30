import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createLocalOverrideService } from '../../../server/src/services/local-override.service.ts';
import { createPostgresDatabase } from '../../../server/src/services/postgres-database.ts';
import { anniversaryPattern, matchesAnniversary } from '../../../server/src/services/database-stats.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;

// Each date becomes one birth (or death) of its own person, so the returned set can be compared by person id.
const DATES = [
  '5 Jan 1850', '05 Jan 1850', '5 January 1850', 'Abt 5 Jan 1850', '5 JAN 1850', '5 jan 1850',
  '15 Jan 1850', '25 Jan 1850', '1805 Jan 12', '12 Feb 1800 or 5 Jan 1801', '5\u00a0Jan 1850',
  '5 Jan', 'Jan 5, 1850', '1850-01-05', '15 Jan', '12 Feb 1850', '12 Jan 1850', '2 Jan 1850',
  '31 Dec 1900', 'Bef 5 Jan 1850', '5 Jan 1850 or 12 Feb 1800', '5-Jan-1850',
];
const TARGETS: [month: number, day: number][] = [[1, 5], [1, 15], [1, 25], [1, 12], [2, 12], [12, 31], [2, 5]];

describePostgres('PostgreSQL On This Day anniversaries', () => {
  const schema = `sparsetree_onthisday_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let db: ReturnType<typeof createPostgresDatabase>;
  let nextEventId = 1;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    store = createPostgresService({ pool });
    await store.initDb();
    db = createPostgresDatabase(store);
  });

  beforeEach(async () => {
    await store.run('TRUNCATE person, database_info, local_override CASCADE');
    nextEventId = 1;
    await store.run(`INSERT INTO database_info (db_id, root_id) VALUES ('tree', NULL), ('other', NULL)`);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function addPerson(id: string, events: { type: string; date: string }[], options: { db?: string; photo?: boolean } = {}) {
    await store.run('INSERT INTO person (person_id, display_name, gender) VALUES (@id, @name, @gender)',
      { id, name: `Person ${id}`, gender: 'male' });
    await store.run('INSERT INTO database_membership (db_id, person_id) VALUES (@db, @id)', { db: options.db ?? 'tree', id });
    for (const event of events) {
      await store.run(
        'INSERT INTO vital_event (id, person_id, event_type, date_original, date_year, source, confidence) VALUES (@eventId, @id, @type, @date, NULL, @source, 1)',
        { eventId: nextEventId++, id, type: event.type, date: event.date, source: `src-${id}-${event.type}` },
      );
    }
    if (options.photo) {
      await store.run(`INSERT INTO media (media_id, person_id, source) VALUES (@mediaId, @id, 'test')`, { mediaId: `m-${id}`, id });
    }
  }

  async function seedDates(dates: string[]) {
    for (const [index, date] of dates.entries()) await addPerson(`d${index}`, [{ type: 'birth', date }]);
  }

  const expectedIds = (dates: string[], month: number, day: number) =>
    dates.flatMap((date, index) => matchesAnniversary(date, month, day) ? [`d${index}`] : []).sort();

  it('returns exactly the dates that matchesAnniversary accepts for each target', async () => {
    await seedDates(DATES);
    for (const [month, day] of TARGETS) {
      const events = await db.getOnThisDay('tree', month, day);
      expect(events.map(event => event.personId).sort(), `${month}/${day}`).toEqual(expectedIds(DATES, month, day));
    }
  });

  it('keeps death events and ignores other event types that share the date', async () => {
    await addPerson('death-match', [{ type: 'death', date: '5 Jan 1900' }]);
    await addPerson('marriage-only', [{ type: 'marriage', date: '5 Jan 1870' }]);
    await addPerson('birth-match', [{ type: 'birth', date: '5 Jan 1850' }, { type: 'death', date: '5 Jan 1920' }]);
    const events = await db.getOnThisDay('tree', 1, 5);
    expect(events.map(event => [event.personId, event.eventType])).toEqual([
      ['birth-match', 'birth'], ['death-match', 'death'], ['birth-match', 'death'],
    ]);
  });

  it('applies local overrides in both directions', async () => {
    const overrides = createLocalOverrideService(store);
    await addPerson('into', [{ type: 'birth', date: '3 Mar 1850' }]);
    await addPerson('out', [{ type: 'birth', date: '5 Jan 1850' }]);
    const intoEvent = await store.queryOne<{ id: string }>(`SELECT id::text FROM vital_event WHERE person_id = 'into'`);
    const outEvent = await store.queryOne<{ id: string }>(`SELECT id::text FROM vital_event WHERE person_id = 'out'`);
    await overrides.setOverride('vital_event', intoEvent!.id, 'birth_date', '5 Jan 1850', '3 Mar 1850');
    await overrides.setOverride('vital_event', outEvent!.id, 'birth_date', '6 Jan 1850', '5 Jan 1850');
    expect((await db.getOnThisDay('tree', 1, 5)).map(event => event.personId)).toEqual(['into']);
    expect((await db.getOnThisDay('tree', 1, 6)).map(event => event.personId)).toEqual(['out']);
    expect(await db.getOnThisDay('tree', 3, 3)).toEqual([]);
  });

  it('excludes people who belong only to another database', async () => {
    await addPerson('tree-person', [{ type: 'birth', date: '5 Jan 1850' }]);
    await addPerson('other-person', [{ type: 'birth', date: '5 Jan 1850' }], { db: 'other' });
    expect((await db.getOnThisDay('tree', 1, 5)).map(event => event.personId)).toEqual(['tree-person']);
    expect((await db.getOnThisDay('other', 1, 5)).map(event => event.personId)).toEqual(['other-person']);
    expect(await db.getOnThisDay('missing', 1, 5)).toEqual([]);
  });

  it('reports hasPhoto from media for matching people only', async () => {
    await addPerson('with-photo', [{ type: 'birth', date: '5 Jan 1850' }], { photo: true });
    // Events sort by year, and ties have no defined order.
    await addPerson('without-photo', [{ type: 'birth', date: '5 Jan 1851' }]);
    await addPerson('photo-non-match', [{ type: 'birth', date: '6 Jan 1850' }], { photo: true });
    const events = await db.getOnThisDay('tree', 1, 5);
    expect(events).toEqual([
      expect.objectContaining({ personId: 'with-photo', hasPhoto: true, dateOriginal: '5 Jan 1850', eventType: 'birth', displayName: 'Person with-photo', gender: 'male' }),
      expect.objectContaining({ personId: 'without-photo', hasPhoto: false }),
    ]);
  });

  it('reads person and media rows only for date matches in the query plan', async () => {
    await seedDates(DATES);
    for (let index = 0; index < 300; index++) await addPerson(`filler-${index}`, [{ type: 'birth', date: `${(index % 27) + 1} Mar 1700` }], { photo: index % 2 === 0 });
    await store.run('ANALYZE');
    const spy = vi.spyOn(store, 'queryAll');
    await db.getOnThisDay('tree', 1, 5);
    const [sql, params] = spy.mock.calls.at(-1)!;
    spy.mockRestore();
    const plan = await store.queryAll<{ 'QUERY PLAN': string }>(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) ${sql}`, params);
    const text = plan.map(row => row['QUERY PLAN']).join('\n');
    const candidates = DATES.filter(date => new RegExp(anniversaryPattern(1, 5), 'i').test(date)).length;
    // PostgreSQL 18 prints fractional row counts. The materialized date filter feeds the join, and the media probe runs once per matching row.
    expect(text).toMatch(new RegExp(`CTE Scan on anniversaries a \\(actual rows=${candidates}(?:\\.0+)? loops=1\\)`));
    expect(text).toMatch(new RegExp(`media(?: \\w+)? \\(actual rows=[\\d.]+ loops=${candidates}\\)`));
    expect(text).not.toMatch(/SubPlan/);
  });
});
