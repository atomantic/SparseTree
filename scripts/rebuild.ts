#!/usr/bin/env node
/**
 * Rebuild database files from existing person JSON files
 * Uses the updated json2person extraction logic
 *
 * Usage:
 *   node scripts/rebuild.ts DB_ID           # Rebuild specific database
 *   node scripts/rebuild.ts --all           # Rebuild all databases
 */

import fs from 'fs';
import path from 'path';
import { parseCliArgs } from './utils/args.ts';

import { json2person } from '../server/src/lib/familysearch/transformer.js';
import { loadFamilySearchTreeFromJson } from '../server/src/lib/json-tree-loader.ts';
import { postgresWriter } from '../server/src/lib/postgres-writer.ts';
import { loadLegacyCanonicalIds } from '../server/src/lib/postgres-local-data-import.ts';
import { idMappingService } from '../server/src/services/id-mapping.service.ts';
import { requireFileId, resolveInside } from '../server/src/utils/paths.ts';
import type { Person, Database } from '@fsf/shared';

const argv = parseCliArgs(process.argv.slice(2), {
  all: { type: 'boolean' }, max: { type: 'string' },
}, 'Usage: node scripts/rebuild.ts DB_ID [--max=N] or node scripts/rebuild.ts --all') as {
  _: (string | number)[];
  all?: boolean;
  max?: string;
};

const [dbId] = argv._ as string[];
const rebuildAll = argv.all;
const requestedMaxGenerations = argv.max === undefined ? undefined : Number(argv.max);
if (requestedMaxGenerations !== undefined && Number.isNaN(requestedMaxGenerations)) {
  console.error('Invalid number for --max');
  process.exit(2);
}

const DATA_DIR = './data';
const PERSON_DIR = `${DATA_DIR}/provider-cache/familysearch`;
let legacyCanonicalIds: ReadonlyMap<string, string> | undefined;

/**
 * Get list of all database files
 */
const getDatabaseFiles = (): { filename: string; rootId: string }[] => {
  return fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.startsWith('db-') && f.endsWith('.json'))
    .map((f) => ({
      filename: f,
      rootId: f.replace(/^db-/, '').replace(/-\d+\.json$/, '').replace(/\.json$/, ''),
    }));
};

/**
 * Read and process a person JSON file
 */
const processPerson = (personId: string, aliases: ReadonlyMap<string, string>): Person | null => {
  const preferredId = aliases.get(personId);
  const preferredFile = preferredId && resolveInside(PERSON_DIR, `${requireFileId(preferredId)}.json`);
  const file = preferredFile && fs.existsSync(preferredFile) ? preferredFile : path.join(PERSON_DIR, `${personId}.json`);
  if (!fs.existsSync(file)) {
    console.log(`  Warning: Missing person file for ${personId}`);
    return null;
  }

  const json = JSON.parse(fs.readFileSync(file, 'utf-8'));
  return json2person(json) ?? null;
};

/**
 * Rebuild a single database
 */
const rebuildDatabase = (dbPath: string, aliases: ReadonlyMap<string, string>): Database | undefined => {
  console.log(`\nRebuilding ${dbPath}...`);

  const previous: Database = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const personIds = Object.keys(previous);
  console.log(`  Found ${personIds.length} persons in database`);

  // Re-process each person
  const db: Database = {};
  let processed = 0;
  for (const id of personIds) {
    const person = processPerson(id, aliases);
    db[id] = person ?? previous[id];
    if (person) processed++;
  }
  if (processed === 0) {
    console.log('  No usable FamilySearch cache records found; leaving the tree unchanged.');
    return;
  }

  // Add children relationships
  Object.keys(db).forEach((id) => {
    const person = db[id];
    if (!person.parents || !person.parents.length) return;
    person.parents.forEach((parentId) => {
      if (!parentId || !db[parentId]) return;
      if (!db[parentId].children) db[parentId].children = [];
      if (db[parentId].children.includes(id)) return;
      db[parentId].children.push(id);
    });
  });

  // Write updated database
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));

  console.log(`  Processed: ${processed}, Kept from saved tree: ${personIds.length - processed}`);
  console.log(`  Database saved to ${dbPath}`);

  // Show sample of new fields
  const sampleId = personIds[0];
  const sample = db[sampleId];
  if (sample) {
    console.log(`\n  Sample person (${sampleId}):`);
    console.log(`    Name: ${sample.name}`);
    console.log(`    Gender: ${sample.gender}`);
    console.log(`    Living: ${sample.living}`);
    if (sample.alternateNames?.length) {
      console.log(`    Alternate names: ${sample.alternateNames.join(', ')}`);
    }
    if (sample.birth) {
      console.log(`    Birth: ${sample.birth.date} at ${sample.birth.place}`);
    }
    if (sample.death) {
      console.log(`    Death: ${sample.death.date} at ${sample.death.place}`);
    }
    if (sample.occupations?.length) {
      console.log(`    Occupations: ${sample.occupations.join(', ')}`);
    }
    if (sample.spouses?.length) {
      console.log(`    Spouses: ${sample.spouses.join(', ')}`);
    }
    console.log(`    Lifespan: ${sample.lifespan}`);
    console.log(`    Location: ${sample.location}`);
  }

  return db;
};

const maxGenerationsFromFilename = (filename: string): number => {
  const match = filename.match(/-(\d+)\.json$/);
  return match ? Number(match[1]) : Infinity;
};

/**
 * Populate PostgreSQL from the read-only FamilySearch cache and a rebuilt tree,
 * when one exists.
 */
const rebuildPostgresDatabase = async (
  rootExternalId: string,
  maxGenerations: number,
  aliases: ReadonlyMap<string, string>,
  fallback?: Database,
): Promise<void> => {
  const { database, missingPersonIds } = await loadFamilySearchTreeFromJson({
    rootExternalId,
    personDir: PERSON_DIR,
    maxGenerations,
    fallback,
    aliases,
  });
  if (!database[rootExternalId]) {
    throw new Error(`Root source file not found: ${path.join(PERSON_DIR, `${rootExternalId}.json`)}`);
  }
  if (missingPersonIds.length > 0) {
    console.warn(`  Warning: ${missingPersonIds.length} referenced person file(s) were missing`);
  }

  legacyCanonicalIds ??= loadLegacyCanonicalIds();
  const result = await postgresWriter.rebuildDatabase({
    rootExternalId,
    // Keep existing members even when updated provider links bypass their saved branch.
    database: requestedMaxGenerations === undefined ? { ...fallback, ...database } : database,
    canonicalIds: legacyCanonicalIds,
  });
  console.log(
    `  PostgreSQL query store rebuilt as ${result.databaseId}: ` +
    `${result.personCount} persons, ${result.parentEdgeCount} parent edges, ` +
    `${result.spouseEdgeCount} spouse edges`
  );
};

const rebuildSavedDatabase = async (filename: string, rootId: string, aliases: ReadonlyMap<string, string>): Promise<void> => {
  const rebuilt = rebuildDatabase(path.join(DATA_DIR, filename), aliases);
  if (rebuilt && postgresWriter.isConfigured()) {
    await rebuildPostgresDatabase(
      rootId,
      requestedMaxGenerations ?? maxGenerationsFromFilename(filename),
      aliases,
      rebuilt,
    );
  }
};

/**
 * Main entry point
 */
const main = async (): Promise<void> => {
  if (!rebuildAll && !dbId) {
    console.error('Usage: node scripts/rebuild.ts DB_ID [--max=N]  or  node scripts/rebuild.ts --all');
    process.exit(1);
  }

  const databases = getDatabaseFiles();
  let aliases: ReadonlyMap<string, string> = new Map();
  if (postgresWriter.isConfigured()) {
    await postgresWriter.init();
    aliases = await idMappingService.getFamilySearchAliases();
  }

  if (rebuildAll) {
    console.log(`Found ${databases.length} databases to rebuild`);
    for (const { filename, rootId } of databases) {
      await rebuildSavedDatabase(filename, rootId, aliases);
    }
  } else {
    // Find matching database
    const match = databases.find(
      (d) => d.rootId === dbId || d.filename === `db-${dbId}.json`
    );

    if (!match && !postgresWriter.isConfigured()) {
      console.error(`Database not found for ID: ${dbId}`);
      console.log('Available databases:');
      databases.forEach((d) => console.log(`  - ${d.rootId} (${d.filename})`));
      process.exit(1);
    }

    if (match) {
      await rebuildSavedDatabase(match.filename, match.rootId, aliases);
    } else {
      await rebuildPostgresDatabase(dbId, requestedMaxGenerations ?? Infinity, aliases);
    }
  }

  console.log('\nRebuild complete!');
};

void main().finally(() => postgresWriter.close());
