import type { PostgresStore } from './postgres-database.ts';
import type { TreeStats } from './database-stats.ts';

// The effective views re-aggregate their tables on every reference, so each is
// referenced once per query and every metric derives from the materialized rows.
const vitalStatsSql = `WITH facts AS (
  SELECT ve.person_id,
    MAX(ve.date_original) FILTER (WHERE ve.event_type = 'birth') AS birth_date,
    MAX(ve.date_original) FILTER (WHERE ve.event_type = 'death') AS death_date,
    MAX(ve.date_year) FILTER (WHERE ve.event_type = 'birth') AS birth_year,
    MAX(ve.date_year) FILTER (WHERE ve.event_type = 'death') AS death_year,
    MAX(ve.place) FILTER (WHERE ve.event_type = 'birth') AS birth_place,
    MAX(ve.place) FILTER (WHERE ve.event_type = 'death') AS death_place
  FROM vital_event_effective ve
  JOIN database_membership dm ON ve.person_id = dm.person_id AND dm.db_id = @dbId
  WHERE ve.event_type IN ('birth', 'death')
  GROUP BY ve.person_id
), people AS MATERIALIZED (
  SELECT f.*, p.gender, p.living FROM facts f JOIN person_effective p ON p.person_id = f.person_id
), lifespan AS (
  SELECT gender, birth_year / 100 AS century, death_year - birth_year AS age
  FROM people WHERE death_year - birth_year BETWEEN 0 AND 120
)
SELECT
  (SELECT json_build_object(
     'hasBirthDate', COUNT(birth_date),
     'hasBirthPlace', COUNT(birth_place),
     'hasDeathDate', COUNT(death_date) FILTER (WHERE living = FALSE),
     'hasDeathPlace', COUNT(death_place) FILTER (WHERE living = FALSE)
   ) FROM people) AS completeness,
  (SELECT COALESCE(json_agg(t ORDER BY century), '[]') FROM (
     SELECT birth_year / 100 AS century, COUNT(*) AS count
     FROM people WHERE birth_year IS NOT NULL GROUP BY 1
   ) t) AS centuries,
  -- "level" is the GROUPING() mask: 3 = overall, 1 = by gender, 2 = by century.
  (SELECT json_agg(t ORDER BY level, gender, century) FROM (
     SELECT GROUPING(gender, century) AS level, gender, century,
       ROUND(AVG(age), 1)::float8 AS "avgAge", COUNT(*) AS count
     FROM lifespan GROUP BY GROUPING SETS ((), (gender), (century))
   ) t) AS lifespans,
  (SELECT COALESCE(json_agg(t ORDER BY count DESC, place), '[]') FROM (
     SELECT birth_place AS place, COUNT(*) AS count
     FROM people WHERE birth_place != '' GROUP BY 1 ORDER BY count DESC, place LIMIT 30
   ) t) AS "birthPlaces",
  -- Last comma-separated segment, left untrimmed: SQL TRIM and JS trim() disagree.
  (SELECT COALESCE(json_agg(t ORDER BY segment), '[]') FROM (
     SELECT regexp_replace(birth_place, '^.*,', '') AS segment, COUNT(*) AS count
     FROM people WHERE birth_place != '' GROUP BY 1
   ) t) AS "birthSegments"`;

interface VitalStats {
  completeness: Omit<TreeStats['completeness'], 'hasPhoto'>;
  centuries: TreeStats['centuries'];
  lifespans: { level: number; gender: string | null; century: number; avgAge: number; count: number }[];
  birthPlaces: TreeStats['birthPlaces'];
  birthSegments: { segment: string; count: number }[];
}

const personStatsSql = `WITH members AS MATERIALIZED (
  SELECT p.gender, p.display_name
  FROM database_membership dm
  JOIN person_effective p ON dm.person_id = p.person_id
  WHERE dm.db_id = @dbId
)
SELECT
  COUNT(*)::int AS "totalPersons",
  json_build_object(
    'male', COUNT(*) FILTER (WHERE gender = 'male'),
    'female', COUNT(*) FILTER (WHERE gender = 'female'),
    'unknown', COUNT(*) FILTER (WHERE gender IS DISTINCT FROM 'male' AND gender IS DISTINCT FROM 'female')
  ) AS gender,
  -- Surname distribution (everything after the first space of display_name, top 30)
  (SELECT COALESCE(json_agg(t ORDER BY count DESC, surname), '[]') FROM (
     SELECT surname, COUNT(*) AS count
     FROM (
       SELECT TRIM(SUBSTR(display_name, STRPOS(display_name, ' ') + 1)) AS surname
       FROM members WHERE STRPOS(display_name, ' ') > 0
     ) named
     WHERE surname != ''
     GROUP BY surname
     HAVING COUNT(*) > 1
     ORDER BY count DESC, surname
     LIMIT 30
   ) t) AS surnames
FROM members`;

type PersonStats = Pick<TreeStats, 'totalPersons' | 'gender' | 'surnames'>;

function topBirthCountries(segments: VitalStats['birthSegments']): TreeStats['birthCountries'] {
  const counts = new Map<string, number>();
  for (const { segment, count } of segments) {
    const country = segment.trim();
    if (country) counts.set(country, (counts.get(country) ?? 0) + count);
  }
  return [...counts]
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);
}

export async function getPostgresTreeStats(store: PostgresStore, dbId: string): Promise<TreeStats> {
  // Four lanes, so one request never holds more than four pooled connections.
  const [vitals, people, [photoResult, occupationRows], [providerRows, favResult, generationRows]] = await Promise.all([
    store.queryOne<VitalStats>(vitalStatsSql, { dbId }),
    store.queryOne<PersonStats>(personStatsSql, { dbId }),
    (async () => [
      await store.queryOne<{ count: number }>(
        `SELECT COUNT(DISTINCT m.person_id)::int as count
         FROM media m
         JOIN database_membership dm ON m.person_id = dm.person_id AND dm.db_id = @dbId`,
        { dbId }
      ),
      // Top occupations from claims table
      await store.queryAll<{ occupation: string; count: number }>(
        `SELECT c.value_text as occupation, COUNT(DISTINCT c.person_id)::int as count
         FROM claim_effective c
         JOIN database_membership dm ON c.person_id = dm.person_id AND dm.db_id = @dbId
         WHERE c.predicate = 'occupation' AND c.value_text IS NOT NULL AND c.value_text != ''
         GROUP BY c.value_text
         ORDER BY count DESC, occupation
         LIMIT 30`,
        { dbId }
      ),
    ] as const)(),
    (async () => [
      await store.queryAll<{ source: string; count: number }>(
        `SELECT ei.source, COUNT(DISTINCT ei.person_id)::int as count
         FROM external_identity ei
         JOIN database_membership dm ON ei.person_id = dm.person_id AND dm.db_id = @dbId
         GROUP BY ei.source
         ORDER BY count DESC, ei.source`,
        { dbId }
      ),
      await store.queryOne<{ count: number }>(
        'SELECT COUNT(*)::int as count FROM favorite WHERE db_id = @dbId',
        { dbId }
      ),
      // Generation distribution (from database_membership)
      await store.queryAll<{ generation: number; count: number }>(
        `SELECT generation, COUNT(*)::int as count
         FROM database_membership
         WHERE db_id = @dbId AND generation IS NOT NULL
         GROUP BY generation
         ORDER BY generation`,
        { dbId }
      ),
    ] as const)(),
  ]);

  const providers: Record<string, number> = {};
  for (const row of providerRows) {
    providers[row.source] = row.count;
  }

  const lifespans = vitals!.lifespans;
  const overall = lifespans.find(r => r.level === 3);

  return {
    totalPersons: people!.totalPersons,
    gender: people!.gender,
    completeness: { ...vitals!.completeness, hasPhoto: photoResult?.count ?? 0 },
    providers,
    favorites: favResult?.count ?? 0,
    generations: generationRows,
    centuries: vitals!.centuries,
    surnames: people!.surnames,
    lifespans: {
      overall: overall?.count ? { avgAge: overall.avgAge, count: overall.count } : null,
      byGender: lifespans.filter(r => r.level === 1)
        .map(r => ({ gender: r.gender ?? 'unknown', avgAge: r.avgAge, count: r.count })),
      byCentury: lifespans.filter(r => r.level === 2)
        .map(r => ({ century: r.century, avgAge: r.avgAge, count: r.count })),
    },
    birthPlaces: vitals!.birthPlaces,
    birthCountries: topBirthCountries(vitals!.birthSegments),
    occupations: occupationRows,
  };
}
