import fs from 'fs';
import path from 'path';
import type { FavoriteData, FavoriteWithPerson, FavoritesList, PersonAugmentation } from '@fsf/shared';
import { postgresService } from '../db/postgres.service.ts';
import { augmentationService } from './augmentation.service.ts';
import { databaseService } from './database.service.ts';
import { PRESET_TAGS } from './favorites.constants.ts';
import { readLegacyFavoriteFiles } from './legacy-favorites.ts';
import { DATA_DIR } from '../utils/paths.ts';
import { buildLifespan } from '../utils/lifespan.ts';

const FAVORITES_DIR = path.join(DATA_DIR, 'favorites');
// Each relation contributes one display value so provider duplicates cannot
// multiply favorites or consume slots in a page.
const FAVORITE_PERSON_JOINS = `
  LEFT JOIN person_effective p ON f.person_id = p.person_id
  LEFT JOIN LATERAL (
    SELECT date_year FROM vital_event_effective
    WHERE person_id = f.person_id AND event_type = 'birth'
  ) birth ON TRUE
  LEFT JOIN LATERAL (
    SELECT date_year FROM vital_event_effective
    WHERE person_id = f.person_id AND event_type = 'death'
  ) death ON TRUE
  LEFT JOIN LATERAL (
    SELECT external_id FROM external_identity
    WHERE person_id = f.person_id AND source = 'familysearch'
    ORDER BY confidence DESC NULLS LAST, id DESC LIMIT 1
  ) ei ON TRUE`;

type PhotoUrlResolver = (personId: string, augmentation?: PersonAugmentation) => string | undefined;

type PostgresFavoriteRow = {
  why_interesting: string | null;
  tags: unknown;
  added_at: Date | string | null;
};

type PostgresFavoritePersonRow = PostgresFavoriteRow & {
  person_id: string;
  display_name: string;
  birth_year: number | null;
  death_year: number | null;
  external_id: string | null;
  db_ids?: string[];
};

const POSTGRES_FAVORITES_BACKFILL = 'postgres_003_favorites_backfill';
const GENERATION_LIMITED_FOLDER = /^(.+)-(\d+)$/;
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
const finishedFavoriteFolders = new Set<string>();
let postgresFavoriteScan: Promise<void> | undefined;

function generationLimitedRootId(folder: string): string | null {
  const match = folder.match(GENERATION_LIMITED_FOLDER);
  if (!match) return null;
  const prefix = match[1];
  // Only strip a trailing generation limit when the prefix is a hyphenated ID
  // (e.g. FamilySearch `KWZJ-VKB`, `ROOT-001`) or a 26-char ULID, so an
  // un-rebuilt digit-ending ID like `ROOT-001` is never stripped to `ROOT`.
  return prefix.includes('-') || ULID_PATTERN.test(prefix) ? prefix : null;
}

async function resolveFavoriteFolderDbId(folder: string): Promise<string | null> {
  const exact = await databaseService.resolveDbId(folder);
  if (exact) return exact;
  const rootId = generationLimitedRootId(folder);
  return rootId ? databaseService.resolveDbId(rootId) : null;
}

function favoriteTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((tag): tag is string => typeof tag === 'string');
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
  } catch {
    return [];
  }
}

function favoriteAddedAt(value: Date | string | null): string {
  if (value instanceof Date) return value.toISOString();
  return value || new Date().toISOString();
}

function mapPostgresFavorite(row: PostgresFavoriteRow): FavoriteData {
  return {
    isFavorite: true,
    whyInteresting: row.why_interesting ?? '',
    tags: favoriteTags(row.tags),
    addedAt: favoriteAddedAt(row.added_at),
  };
}

async function seedPostgresFavoritesForTree(dbId: string, folders: string[]): Promise<boolean> {
  return postgresService.transaction(async tx => {
    // Serialize imports for this tree and keep it from being deleted mid-import.
    const tree = await tx.queryOne<{ legacy_covered: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM migration WHERE name = @legacyName AND applied_at >= database_info.created_at
       ) AS legacy_covered
       FROM database_info WHERE db_id = @dbId FOR UPDATE`,
      { dbId, legacyName: POSTGRES_FAVORITES_BACKFILL }
    );
    if (!tree) return false;
    if (tree.legacy_covered) return true;

    const marker = await tx.queryOne(
      `INSERT INTO migration (name) VALUES (@name)
       ON CONFLICT (name) DO NOTHING RETURNING name`,
      { name: `${POSTGRES_FAVORITES_BACKFILL}:${dbId}` }
    );
    if (!marker) return true;

    for (const folder of folders) {
      const directory = path.join(FAVORITES_DIR, folder);
      const files = fs.readdirSync(directory).filter(file => file.endsWith('.json'));
      for (const file of files) {
        let favorite: FavoriteData;
        try {
          favorite = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf-8'));
        } catch {
          continue;
        }
        if (!favorite?.isFavorite) continue;
        const personId = await resolvePostgresPersonId(file.slice(0, -'.json'.length), tx.queryOne);
        if (!personId) continue;
        await tx.run(
          `INSERT INTO favorite (db_id, person_id, why_interesting, tags, added_at)
           SELECT @dbId, @personId, @why, @tags::jsonb, @addedAt
           WHERE EXISTS (SELECT 1 FROM person WHERE person_id = @personId)
           ON CONFLICT (db_id, person_id) DO NOTHING`,
          {
            dbId,
            personId,
            why: typeof favorite.whyInteresting === 'string' ? favorite.whyInteresting : '',
            tags: JSON.stringify(favoriteTags(favorite.tags)),
            addedAt: favoriteAddedAt(favorite.addedAt),
          }
        );
      }
    }
    return true;
  });
}

async function scanPostgresFavoriteFolders(): Promise<void> {
  if (!fs.existsSync(FAVORITES_DIR)) return;

  const foldersByTree = new Map<string, string[]>();
  for (const folder of fs.readdirSync(FAVORITES_DIR)) {
    if (finishedFavoriteFolders.has(folder) || !fs.statSync(path.join(FAVORITES_DIR, folder)).isDirectory()) continue;
    const dbId = await resolveFavoriteFolderDbId(folder);
    // The tree may still be waiting for its first PostgreSQL rebuild.
    if (!dbId) continue;
    const folders = foldersByTree.get(dbId);
    if (folders) folders.push(folder);
    else foldersByTree.set(dbId, [folder]);
  }

  for (const [dbId, folders] of foldersByTree) {
    if (await seedPostgresFavoritesForTree(dbId, folders)) {
      for (const folder of folders) finishedFavoriteFolders.add(folder);
    }
  }
}

function ensurePostgresFavoritesSeeded(): Promise<void> {
  postgresFavoriteScan ??= scanPostgresFavoriteFolders().finally(() => {
    postgresFavoriteScan = undefined;
  });
  return postgresFavoriteScan;
}

async function resolvePostgresPersonId(
  personId: string,
  queryOne = postgresService.queryOne,
): Promise<string | null> {
  const row = await queryOne<{ person_id: string }>(
    `SELECT person_id FROM person WHERE person_id = @personId
     UNION ALL
     SELECT person_id FROM external_identity WHERE source = 'familysearch' AND external_id = @personId
     LIMIT 1`,
    { personId }
  );
  return row?.person_id ?? null;
}

export async function getDbFavoritePostgres(dbId: string, personId: string): Promise<FavoriteData | null> {
  await ensurePostgresFavoritesSeeded();
  const [internalDbId, canonicalPersonId] = await Promise.all([
    databaseService.resolveDbId(dbId),
    resolvePostgresPersonId(personId),
  ]);
  if (!internalDbId || !canonicalPersonId) return null;

  const row = await postgresService.queryOne<PostgresFavoriteRow>(
    `SELECT why_interesting, tags, added_at FROM favorite
     WHERE db_id = @dbId AND person_id = @personId`,
    { dbId: internalDbId, personId: canonicalPersonId }
  );
  return row ? mapPostgresFavorite(row) : null;
}

export async function setDbFavoritePostgres(
  dbId: string,
  personId: string,
  whyInteresting: string,
  tags: string[]
): Promise<FavoriteData> {
  await ensurePostgresFavoritesSeeded();
  const internalDbId = await databaseService.resolveDbId(dbId);
  if (!internalDbId) throw new Error(`Database ${dbId} not found`);

  const canonicalPersonId = await resolvePostgresPersonId(personId);
  if (!canonicalPersonId) throw new Error(`Person ${personId} not found`);

  const row = await postgresService.queryOne<PostgresFavoriteRow>(
    `INSERT INTO favorite (db_id, person_id, why_interesting, tags, added_at)
     VALUES (@dbId, @personId, @why, @tags::jsonb, @addedAt)
     ON CONFLICT (db_id, person_id) DO UPDATE SET
       why_interesting = EXCLUDED.why_interesting,
       tags = EXCLUDED.tags,
       added_at = EXCLUDED.added_at
     RETURNING why_interesting, tags, added_at`,
    {
      dbId: internalDbId,
      personId: canonicalPersonId,
      why: whyInteresting,
      tags: JSON.stringify(tags),
      addedAt: new Date().toISOString(),
    }
  );
  if (!row) throw new Error('Failed to set favorite');
  return mapPostgresFavorite(row);
}

export async function removeDbFavoritePostgres(dbId: string, personId: string): Promise<boolean> {
  await ensurePostgresFavoritesSeeded();
  const [internalDbId, canonicalPersonId] = await Promise.all([
    databaseService.resolveDbId(dbId),
    resolvePostgresPersonId(personId),
  ]);
  if (!internalDbId || !canonicalPersonId) return false;

  const result = await postgresService.run(
    'DELETE FROM favorite WHERE db_id = @dbId AND person_id = @personId',
    { dbId: internalDbId, personId: canonicalPersonId }
  );
  return (result.rowCount ?? 0) > 0;
}

export async function listDbFavoritesPostgres(dbId: string, page: number, limit: number, photoResolver: PhotoUrlResolver): Promise<FavoritesList> {
  await ensurePostgresFavoritesSeeded();
  const internalDbId = await databaseService.resolveDbId(dbId);
  if (!internalDbId) {
    return { favorites: [], total: 0, page, limit, totalPages: 0, allTags: [...PRESET_TAGS] };
  }

  const count = await postgresService.queryOne<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM favorite WHERE db_id = @dbId',
    { dbId: internalDbId }
  );
  const total = Number(count?.count ?? 0);
  if (total === 0) return { favorites: [], total: 0, page, limit, totalPages: 0, allTags: [] };

  const tagRows = await postgresService.queryAll<{ tag: string }>(
    `SELECT DISTINCT tags.tag FROM favorite f
     CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(f.tags, '[]'::jsonb)) AS tags(tag)
     WHERE f.db_id = @dbId`,
    { dbId: internalDbId }
  );
  const allTags = new Set<string>(PRESET_TAGS);
  tagRows.forEach(({ tag }) => allTags.add(tag));

  const rows = await postgresService.queryAll<PostgresFavoritePersonRow>(
    `SELECT f.person_id, f.why_interesting, f.tags, f.added_at, p.display_name,
            birth.date_year AS birth_year, death.date_year AS death_year,
            ei.external_id
     FROM favorite f
     ${FAVORITE_PERSON_JOINS}
     WHERE f.db_id = @dbId
     ORDER BY f.added_at DESC, f.person_id
     LIMIT @limit OFFSET @offset`,
    { dbId: internalDbId, limit, offset: (page - 1) * limit }
  );

  const favorites: FavoriteWithPerson[] = [];
  for (const row of rows) {
    const augmentation = await augmentationService.getAugmentation(row.person_id);
    favorites.push({
      personId: row.person_id,
      externalId: row.external_id ?? undefined,
      name: row.display_name,
      lifespan: buildLifespan(row.birth_year, row.death_year),
      photoUrl: photoResolver(row.person_id, augmentation || undefined),
      favorite: mapPostgresFavorite(row),
      databases: [internalDbId],
    });
  }

  return { favorites, total, page, limit, totalPages: Math.ceil(total / limit), allTags: [...allTags].sort() };
}

export async function getDbTagsPostgres(dbId: string): Promise<string[]> {
  await ensurePostgresFavoritesSeeded();
  const internalDbId = await databaseService.resolveDbId(dbId);
  if (!internalDbId) return [...PRESET_TAGS];

  const rows = await postgresService.queryAll<{ tag: string }>(
    `SELECT DISTINCT tags.tag FROM favorite f
     CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(f.tags, '[]'::jsonb)) AS tags(tag)
     WHERE f.db_id = @dbId`,
    { dbId: internalDbId }
  );
  return [...new Set([...PRESET_TAGS, ...rows.map(({ tag }) => tag)])].sort();
}

async function readLegacyFavoritesPostgres() {
  const files = (await readLegacyFavoriteFiles()).map(({ personId, favorite, updatedAt }) => ({
    external_id: personId, favorite, file_updated_at: updatedAt,
  }));
  const rows = await postgresService.queryAll<{ person_id: string; favorite: FavoriteData }>(
    `WITH resolved_files AS (
       SELECT COALESCE(p.person_id, ei.person_id, files.external_id) AS person_id,
              files.external_id, files.favorite, files.file_updated_at
       FROM jsonb_to_recordset(@files::jsonb) AS files(external_id text, favorite jsonb, file_updated_at text)
       LEFT JOIN person p ON p.person_id = files.external_id
       LEFT JOIN LATERAL (
         SELECT person_id FROM external_identity
         WHERE source = 'familysearch' AND external_id = files.external_id ORDER BY id LIMIT 1
       ) ei ON TRUE
     ), file_favorites AS (
       SELECT DISTINCT ON (f.person_id) f.person_id, f.favorite FROM resolved_files f
       WHERE NOT EXISTS (
         SELECT 1 FROM person_augmentation a
         WHERE a.person_id = f.person_id
           AND (
             a.data ? 'favorite'
             -- The old delete removed the key and wrote an ISO updatedAt.
             OR a.data->>'updatedAt' >= f.file_updated_at
           )
       )
       ORDER BY f.person_id, (f.person_id = f.external_id) DESC, f.external_id
     )
     SELECT person_id, favorite FROM file_favorites
     UNION ALL
     SELECT person_id, data->'favorite' FROM person_augmentation
     WHERE data->'favorite'->'isFavorite' = 'true'::jsonb`,
    { files: JSON.stringify(files) }
  );

  return rows.map(({ person_id, favorite }) => {
    const timestamp = Date.parse(favorite.addedAt);
    return {
      person_id,
      why_interesting: favorite.whyInteresting,
      tags: favoriteTags(favorite.tags),
      added_at: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    };
  });
}

const GLOBAL_FAVORITES = `WITH global_favorites AS (
  SELECT id, person_id, why_interesting, tags, added_at FROM favorite
  UNION ALL
  SELECT NULL, legacy.person_id, legacy.why_interesting, legacy.tags, legacy.added_at
  FROM jsonb_to_recordset(@legacy::jsonb) AS legacy(
    person_id text, why_interesting text, tags jsonb, added_at timestamptz
  )
  WHERE NOT EXISTS (SELECT 1 FROM favorite f WHERE f.person_id = legacy.person_id)
)`;

export async function listFavoritesPostgres(page: number, limit: number, photoResolver: PhotoUrlResolver): Promise<FavoritesList> {
  await ensurePostgresFavoritesSeeded();
  const legacy = JSON.stringify(await readLegacyFavoritesPostgres());
  const count = await postgresService.queryOne<{ count: number }>(
    `${GLOBAL_FAVORITES} SELECT COUNT(DISTINCT person_id)::int AS count FROM global_favorites`,
    { legacy }
  );
  const total = Number(count?.count ?? 0);
  if (total === 0) {
    return { favorites: [], total: 0, page, limit, totalPages: 0, allTags: [...PRESET_TAGS] };
  }

  const tagRows = await postgresService.queryAll<{ tag: string }>(
    `${GLOBAL_FAVORITES} SELECT DISTINCT tags.tag FROM global_favorites f
     CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(f.tags, '[]'::jsonb)) AS tags(tag)`,
    { legacy }
  );
  const allTags = new Set<string>(PRESET_TAGS);
  tagRows.forEach(({ tag }) => allTags.add(tag));

  const rows = await postgresService.queryAll<PostgresFavoritePersonRow>(
    `${GLOBAL_FAVORITES}, latest_favorites AS (
       SELECT DISTINCT ON (person_id) person_id, why_interesting, tags, added_at
       FROM global_favorites ORDER BY person_id, added_at DESC NULLS LAST, id DESC
     ), favorite_page AS (
       SELECT * FROM latest_favorites
       ORDER BY added_at DESC NULLS LAST, person_id LIMIT @limit OFFSET @offset
     )
     SELECT f.person_id, f.why_interesting, f.tags, f.added_at, COALESCE(p.display_name, f.person_id) AS display_name,
            birth.date_year AS birth_year, death.date_year AS death_year,
            ei.external_id, scopes.db_ids
     FROM favorite_page f
     ${FAVORITE_PERSON_JOINS}
     LEFT JOIN LATERAL (
       SELECT array_agg(db_id ORDER BY added_at DESC, db_id) AS db_ids
       FROM favorite WHERE person_id = f.person_id
     ) scopes ON TRUE
     ORDER BY f.added_at DESC NULLS LAST, f.person_id`,
    { legacy, limit, offset: (page - 1) * limit }
  );

  const favorites: FavoriteWithPerson[] = [];
  for (const row of rows) {
    const augmentation = await augmentationService.getAugmentation(row.person_id);
    favorites.push({
      personId: row.person_id,
      externalId: row.external_id ?? undefined,
      name: row.display_name,
      lifespan: buildLifespan(row.birth_year, row.death_year),
      photoUrl: photoResolver(row.person_id, augmentation || undefined),
      favorite: mapPostgresFavorite(row),
      databases: row.db_ids ?? [],
    });
  }

  return {
    favorites, total, page, limit,
    totalPages: Math.ceil(total / limit), allTags: [...allTags].sort(),
  };
}

export async function getFavoritesInDatabasePostgres(dbId: string): Promise<FavoriteWithPerson[]> {
  await ensurePostgresFavoritesSeeded();
  const internalDbId = await databaseService.resolveDbId(dbId);
  if (!internalDbId) return [];

  const rows = await postgresService.queryAll<PostgresFavoritePersonRow>(
    `SELECT f.person_id, f.why_interesting, f.tags, f.added_at, p.display_name,
            birth.date_year AS birth_year, death.date_year AS death_year,
            ei.external_id
     FROM favorite f
     ${FAVORITE_PERSON_JOINS}
     WHERE f.db_id = @dbId`,
    { dbId: internalDbId }
  );

  return rows.map(row => ({
    personId: row.person_id,
    externalId: row.external_id ?? undefined,
    name: row.display_name,
    lifespan: buildLifespan(row.birth_year, row.death_year),
    photoUrl: undefined,
    favorite: mapPostgresFavorite(row),
    databases: [internalDbId],
  }));
}

export async function getAllTagsPostgres(): Promise<string[]> {
  await ensurePostgresFavoritesSeeded();
  const rows = await postgresService.queryAll<{ tag: string }>(
    `SELECT DISTINCT tags.tag FROM favorite f
     CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(f.tags, '[]'::jsonb)) AS tags(tag)`
  );
  return [...new Set([...PRESET_TAGS, ...rows.map(({ tag }) => tag)])].sort();
}
