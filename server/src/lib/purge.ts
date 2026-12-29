/**
 * Remove one or more people's data.
 *
 * Default mode clears provider caches so records can be downloaded again.
 * Erase mode removes the person from PostgreSQL and from every data folder.
 *
 * IDs are only ever compared with listed file names and file contents. They are
 * never joined into a path, so an ID cannot reach outside the data folder.
 */

import fs from 'node:fs';
import path from 'node:path';
import { postgresService, type createPostgresService } from '../db/postgres.service.ts';
import { createBlobService } from '../services/blob.service.ts';
import { DATA_DIR, getLocalPhotoSuffix, requireFileId } from '../utils/paths.ts';

type Store = ReturnType<typeof createPostgresService>;
type Transaction = Parameters<Parameters<Store['transaction']>[0]>[0];

export interface PurgeOptions {
  ids: string[];
  erase?: boolean;
  dryRun?: boolean;
  dataDir?: string;
  store?: Store;
}

export interface PurgeResult {
  /** Removed (or, for a dry run, matching) files, relative to the data folder. */
  files: string[];
  /** Removed (or matching) row counts by table. */
  rows: Record<string, number>;
  /** Stored photos the erased people had. Shared ones are kept. */
  photos: number;
  /** Every ID that was matched. */
  ids: string[];
  /** True when erase ran without a configured PostgreSQL. */
  databaseSkipped: boolean;
}

/** A provider ID. `source` is unknown for IDs typed on the command line. */
interface Identity { source?: string; id: string }

const PHOTO_SUFFIXES = (['familysearch', 'ancestry', 'wikitree', 'wiki', 'linkedin', '23andme'] as const)
  .map(getLocalPhotoSuffix);

/** Tables whose rows PostgreSQL removes together with the person row. */
const CASCADES: Array<[table: string, ...columns: string[]]> = [
  ['external_identity', 'person_id'],
  ['parent_edge', 'child_id', 'parent_id'],
  ['spouse_edge', 'person1_id', 'person2_id'],
  ['vital_event', 'person_id'],
  ['claim', 'person_id'],
  ['life_event', 'person_id'],
  ['note', 'person_id'],
  ['database_membership', 'person_id'],
  ['favorite', 'person_id'],
  ['discovery_dismissed', 'person_id'],
  ['person_augmentation', 'person_id'],
  ['media', 'person_id'],
  ['description', 'person_id'],
  ['provider_mapping', 'person_id'],
  ['person_search', 'person_id'],
  ['review_decision', 'person_id', 'parent_id'],
];

/**
 * A quoted-content match on a short word such as "name" or "1" would match
 * nearly every cache file, so IDs need four characters and a digit or hyphen.
 */
const isDistinctive = (id: string): boolean => id.length >= 4 && /[\d-]/.test(id);

function validateIds(ids: string[]): string[] {
  const unique = [...new Set(ids.map(id => id.trim()))];
  if (!unique.length) throw new Error('No IDs given');
  for (const id of unique) {
    requireFileId(id);
    if (!isDistinctive(id) || /["*?]/.test(id)) {
      throw new Error(`Refusing ID "${id}": it is too short or generic to match safely`);
    }
  }
  return unique;
}

function listFiles(directory: string, recursive = true): string[] {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    // Dirent does not follow links, so a linked directory is never descended.
    if (entry.isDirectory()) return recursive ? listFiles(file) : [];
    return [file];
  });
}

const isTreeFile = (name: string): boolean => /^db-.*\.json$/.test(name) || name.endsWith('.tsv');
const treeFiles = (dataDir: string): string[] =>
  listFiles(dataDir, false).filter(file => isTreeFile(path.basename(file)));
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

function readText(file: string): string {
  if (!/\.(json|tsv)$/.test(file) || !fs.lstatSync(file).isFile()) return '';
  return fs.readFileSync(file, 'utf8');
}

interface Matcher {
  identities: Identity[];
  /** `source\0id` pairs that belong to somebody who is not being removed. */
  protectedIds: Set<string>;
}

const key = (source: string, id: string): string => `${source}\0${id}`;

/** IDs that may match a file kept in the given provider's namespace. */
function idsFor({ identities, protectedIds }: Matcher, source: string): string[] {
  return identities.map(identity => identity.id).filter(id => !protectedIds.has(key(source, id)));
}

/** Provider caches and tree files: named after the ID or mentions it in quotes. */
function matchCacheFiles(dataDir: string, matcher: Matcher): string[] {
  const providerCache = path.join(dataDir, 'provider-cache');
  const candidates = [
    ...listFiles(path.join(dataDir, 'person')),
    ...listFiles(path.join(dataDir, 'scrape')),
    ...listFiles(providerCache),
    ...treeFiles(dataDir),
  ];
  const othersIds = new Set([...matcher.protectedIds].map(pair => pair.split('\0')[1]));
  return candidates.filter(file => {
    const relative = path.relative(providerCache, file).split(path.sep);
    const source = relative[0] !== '..' && relative.length > 1 ? relative[0] : 'familysearch';
    const ids = idsFor(matcher, source);
    if (ids.includes(path.parse(file).name)) return true;
    const content = readText(file);
    return ids.some(id => isDistinctive(id) && !othersIds.has(id) && content.includes(`"${id}"`));
  });
}

/** Files erase removes on top of the caches. */
function matchPersonalFiles(dataDir: string, matcher: Matcher): string[] {
  const ids = idsFor(matcher, 'familysearch');
  const named = ['augment', 'favorites', 'pruned']
    .flatMap(folder => listFiles(path.join(dataDir, folder)))
    .filter(file => ids.includes(path.parse(file).name));

  const photos = listFiles(path.join(dataDir, 'photos')).filter(file => {
    const stem = path.parse(file).name;
    return ids.includes(stem) || PHOTO_SUFFIXES.some(suffix =>
      stem.endsWith(`-${suffix}`) && idsFor(matcher, suffix).includes(stem.slice(0, -suffix.length - 1)));
  });

  // TSV exports do not quote IDs, and GEDCOM trees hold the ID without its tree prefix.
  const trees = treeFiles(dataDir).filter(file => {
    const name = path.basename(file);
    if (name.endsWith('.tsv')) {
      return fs.readFileSync(file, 'utf8').split('\n')
        .some(line => line.split('\t').slice(1, 3).join('+').split('+').some(field => ids.includes(field)));
    }
    return matcher.identities.some(({ source, id }) => {
      const separator = id.indexOf(':');
      return source === 'gedcom' && name === `db-${id.slice(0, separator)}.json`
        && Object.hasOwn(readJson(file), id.slice(separator + 1));
    });
  });

  return [...named, ...photos, ...trees];
}

/** Provider IDs recorded in augmentation data. */
function platformIdentities(data: { platforms?: Array<{ platform?: string; externalId?: string }> } | null): Identity[] {
  return (data?.platforms ?? []).flatMap(ref => ref.externalId ? [{ source: ref.platform, id: ref.externalId }] : []);
}

/** Without PostgreSQL, augmentation files and JSON trees hold the only ID links. */
function resolveFromFiles(dataDir: string, ids: string[]): Identity[] {
  const identities: Identity[] = [];
  const known = new Set(ids);
  const augmented = listFiles(path.join(dataDir, 'augment'), false).filter(file => file.endsWith('.json'))
    .map(file => ({ fileId: path.parse(file).name, refs: platformIdentities(readJson(file)) }));

  for (const id of ids) {
    const owners = augmented.filter(item => item.fileId === id || item.refs.some(ref => ref.id === id));
    if (owners.length > 1 && !owners.some(item => item.fileId === id)) {
      throw new Error(`"${id}" matches more than one person (${owners.map(item => item.fileId).join(', ')}); use one of those IDs`);
    }
  }
  for (const file of treeFiles(dataDir).filter(name => name.endsWith('.json'))) {
    for (const [externalId, person] of Object.entries<{ canonicalId?: string }>(readJson(file))) {
      if (!person.canonicalId || (!known.has(externalId) && !known.has(person.canonicalId))) continue;
      for (const [source, id] of [['familysearch', externalId], [undefined, person.canonicalId]] as const) {
        known.add(id);
        identities.push({ source, id });
      }
    }
  }
  for (const { fileId, refs } of augmented) {
    if (!known.has(fileId) && !refs.some(ref => ids.includes(ref.id))) continue;
    identities.push({ id: fileId }, ...refs);
  }
  return identities;
}

async function resolveFromDatabase(store: Store, ids: string[]) {
  const persons = new Set<string>();
  for (const id of ids) {
    const exact = await store.queryOne<{ person_id: string }>(
      'SELECT person_id FROM person WHERE person_id = @id', { id });
    const matches = exact ? [exact] : await store.queryAll<{ person_id: string }>(
      'SELECT DISTINCT person_id FROM external_identity WHERE external_id = @id', { id });
    if (matches.length > 1) {
      throw new Error(`"${id}" matches more than one person (${matches.map(row => row.person_id).join(', ')}); use one of those IDs`);
    }
    if (matches.length) persons.add(matches[0].person_id);
  }

  const personIds = [...persons];
  const rows = await store.queryAll<{ source: string; id: string }>(
    `SELECT source, external_id AS id FROM external_identity WHERE person_id = ANY(@personIds::text[])
     UNION SELECT provider, account_id FROM provider_mapping
       WHERE person_id = ANY(@personIds::text[]) AND account_id IS NOT NULL`, { personIds });
  const augmentations = await store.queryAll<{ data: Parameters<typeof platformIdentities>[0] }>(
    'SELECT data FROM person_augmentation WHERE person_id = ANY(@personIds::text[])', { personIds });
  const identities: Identity[] = [
    ...personIds.map(id => ({ id })),
    ...rows,
    ...augmentations.flatMap(row => platformIdentities(row.data)),
  ];
  return { personIds, identities };
}

function assertNoRootFile(dataDir: string, ids: string[]): void {
  for (const file of treeFiles(dataDir)) {
    const name = path.basename(file);
    const root = ids.find(id => name === `db-${id}.json`
      || (name.startsWith(`db-${id}-`) && /^\d+\.json$/.test(name.slice(id.length + 4))));
    if (root) throw new Error(`${root} is the root of the tree in ${name}. Remove that root first; nothing was changed.`);
  }
}

async function assertNotRoot(tx: Pick<Store, 'queryOne'>, personIds: string[]): Promise<void> {
  const root = await tx.queryOne<{ db_id: string }>(
    `SELECT db_id FROM database_info
     WHERE root_id = ANY(@personIds::text[]) OR db_id = ANY(@personIds::text[]) LIMIT 1`, { personIds });
  if (root) throw new Error(`This person is the root of tree ${root.db_id}. Remove that root first; nothing was changed.`);
}

/**
 * Count (dry run) or delete the people's rows. Returns row counts and the
 * photos they had.
 */
async function eraseRows(tx: Transaction, personIds: string[], dryRun: boolean) {
  const rows: Record<string, number> = {};
  const params: Record<string, unknown> = { personIds };
  const add = (table: string, count: number) => { if (count) rows[table] = (rows[table] ?? 0) + count; };
  const count = async (table: string, where: string) => {
    const row = await tx.queryOne<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${table} WHERE ${where}`, params);
    add(table, row?.count ?? 0);
  };
  const remove = async (table: string, where: string) => {
    if (dryRun) return count(table, where);
    add(table, (await tx.run(`DELETE FROM ${table} WHERE ${where}`, params)).rowCount ?? 0);
  };

  const media = await tx.queryAll<{ blob_hash: string }>(
    'SELECT DISTINCT blob_hash FROM media WHERE person_id = ANY(@personIds::text[]) AND blob_hash IS NOT NULL', params);
  for (const [table, ...columns] of CASCADES) {
    // review_decision arrives with a later migration than the baseline schema.
    const exists = await tx.queryOne<{ exists: boolean }>('SELECT to_regclass(@table) IS NOT NULL AS exists', { table });
    if (exists?.exists) await count(table, columns.map(column => `${column} = ANY(@personIds::text[])`).join(' OR '));
  }

  // Polymorphic rows have no foreign key. vital_event IDs are integers, so they
  // only match with their type; the other IDs are unique on their own.
  const children = await tx.queryAll<{ id: string }>(
    `SELECT claim_id AS id FROM claim WHERE person_id = ANY(@personIds::text[])
     UNION SELECT event_id FROM life_event WHERE person_id = ANY(@personIds::text[])
     UNION SELECT note_id FROM note WHERE person_id = ANY(@personIds::text[])`, params);
  const events = await tx.queryAll<{ id: string }>(
    'SELECT id::text AS id FROM vital_event WHERE person_id = ANY(@personIds::text[])', params);
  params.entityIds = [...personIds, ...children.map(row => row.id)];
  params.eventIds = events.map(row => row.id);
  for (const table of ['local_override', 'source_citation', 'sync_log']) {
    await remove(table,
      `entity_id = ANY(@entityIds::text[]) OR (entity_type = 'vital_event' AND entity_id = ANY(@eventIds::text[]))`);
  }

  // Audit rows about other people can quote this person's ID, e.g. duplicate suspects.
  const mentions = (...columns: string[]) => `EXISTS (SELECT 1 FROM unnest(@personIds::text[]) AS erased(id)
    WHERE ${columns.map(column => `strpos(COALESCE(${column}, ''), erased.id) > 0`).join(' OR ')})`;
  await remove('audit_change', `person_id = ANY(@personIds::text[]) OR ${mentions('old_value', 'new_value')}`);
  await remove('audit_issue',
    `person_id = ANY(@personIds::text[]) OR ${mentions('description', 'current_value', 'suggested_value')}`);
  await remove('audit_run', 'root_person_id = ANY(@personIds::text[]) OR db_id = ANY(@personIds::text[])');
  if (!dryRun) {
    await tx.run(
      `UPDATE audit_run SET cursor = (
         SELECT jsonb_object_agg(field.key, CASE WHEN jsonb_typeof(field.value) = 'array'
           THEN (SELECT COALESCE(jsonb_agg(item), '[]'::jsonb) FROM jsonb_array_elements(field.value) AS item
                 WHERE NOT (item #>> '{}' = ANY(@personIds::text[])))
           ELSE field.value END)
         FROM jsonb_each(audit_run.cursor) AS field)
       WHERE EXISTS (SELECT 1 FROM unnest(@personIds::text[]) AS erased(id) WHERE strpos(cursor::text, erased.id) > 0)`,
      params);
    await tx.run(
      `UPDATE database_info AS info SET person_count = GREATEST(info.person_count - removed.count, 0)
       FROM (SELECT db_id, COUNT(*)::int AS count FROM database_membership
             WHERE person_id = ANY(@personIds::text[]) GROUP BY db_id) AS removed
       WHERE info.db_id = removed.db_id`, params);
  }
  // Leftovers of a removed tree that was keyed by this person.
  for (const table of ['favorite', 'discovery_dismissed', 'database_membership']) {
    await remove(table, 'db_id = ANY(@personIds::text[]) AND NOT (person_id = ANY(@personIds::text[]))');
  }
  await remove('person', 'person_id = ANY(@personIds::text[])');

  return { rows, blobHashes: media.map(row => row.blob_hash) };
}

export async function purge({
  ids: requested, erase = false, dryRun = false, dataDir = DATA_DIR, store = postgresService,
}: PurgeOptions): Promise<PurgeResult> {
  const ids = validateIds(requested);
  const useDatabase = erase && store.isConfigured();
  const matcher: Matcher = { identities: ids.map(id => ({ id })), protectedIds: new Set() };
  let personIds: string[] = [];

  if (useDatabase) {
    // Any connection failure throws here, before a file or row is touched.
    const resolved = await resolveFromDatabase(store, ids);
    personIds = resolved.personIds;
    matcher.identities.push(...resolved.identities);
    await assertNotRoot(store, personIds);
  } else if (erase) {
    matcher.identities.push(...resolveFromFiles(dataDir, ids));
  }

  const allIds = [...new Set(matcher.identities.map(identity => identity.id))];
  if (useDatabase) {
    const others = await store.queryAll<{ source: string; external_id: string }>(
      `SELECT source, external_id FROM external_identity
       WHERE external_id = ANY(@allIds::text[]) AND NOT (person_id = ANY(@personIds::text[]))`,
      { allIds, personIds });
    matcher.protectedIds = new Set(others.map(row => key(row.source, row.external_id)));
  }
  if (erase) assertNoRootFile(dataDir, idsFor(matcher, 'familysearch'));

  // Read every candidate before deleting anything, so a read error changes nothing.
  const files = [...new Set([
    ...matchCacheFiles(dataDir, matcher),
    ...(erase ? matchPersonalFiles(dataDir, matcher) : []),
  ])];

  let rows: Record<string, number> = {};
  let blobHashes: string[] = [];
  if (useDatabase && personIds.length) {
    ({ rows, blobHashes } = await store.transaction(async tx => {
      await tx.queryAll('SELECT person_id FROM person WHERE person_id = ANY(@personIds::text[]) FOR UPDATE', { personIds });
      await assertNotRoot(tx, personIds);
      return eraseRows(tx, personIds, dryRun);
    }));
  }

  if (!dryRun) {
    const blobs = createBlobService({ store, dataDir });
    for (const hash of blobHashes) await blobs.deleteBlob(hash);
    for (const file of files) fs.rmSync(file, { force: true });
  }

  return {
    files: files.map(file => path.relative(dataDir, file)).sort(),
    rows,
    photos: blobHashes.length,
    ids: allIds,
    databaseSkipped: erase && !useDatabase,
  };
}
