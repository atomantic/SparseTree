#!/usr/bin/env node
/**
 * FamilySearch ancestry indexer CLI
 *
 * Usage:
 *   FS_ACCESS_TOKEN=YOUR_TOKEN node scripts/index.ts PERSON_ID [options]
 *
 * Options:
 *   --max=N          Refresh up to N generations, keeping any saved full tree
 *   --ignore=ID1,ID2 Skip specific person IDs
 *   --cache=all|complete|none  Cache behavior (default: all)
 *   --oldest=YEAR    Only include people born after YEAR (supports BC notation)
 *   --tsv=true       Also log to TSV file during indexing
 */

import fs from 'fs';
import { setTimeout as delay } from 'node:timers/promises';
import { parseCliArgs } from './utils/args.ts';

import { fscget, type FetchError } from '../server/src/lib/familysearch/fetcher.ts';
import { json2person } from '../server/src/lib/familysearch/transformer.js';
import { config } from '../server/src/lib/config.ts';
import { randInt } from '../server/src/utils/randInt.ts';
import { postgresWriter } from '../server/src/lib/postgres-writer.ts';
import { loadLegacyCanonicalIds } from '../server/src/lib/postgres-local-data-import.ts';
import { idMappingService } from '../server/src/services/id-mapping.service.ts';
import { requireFileId, resolveInside } from '../server/src/utils/paths.ts';
import { logPerson } from './utils/logPerson.ts';
import type { Database, Person } from '@fsf/shared';

// Ensure provider cache directory exists
const PROVIDER_CACHE_DIR = './data/provider-cache/familysearch';
if (!fs.existsSync(PROVIDER_CACHE_DIR)) {
  fs.mkdirSync(PROVIDER_CACHE_DIR, { recursive: true });
}

const argv = parseCliArgs(process.argv.slice(2), {
  max: { type: 'string' }, ignore: { type: 'string' }, cache: { type: 'string' },
  oldest: { type: 'string' }, tsv: { type: 'boolean' },
}, 'Usage: node scripts/index.ts PERSON_ID [--max=N] [--ignore=ID1,ID2] [--cache=all|complete|none] [--oldest=YEAR] [--tsv=true]') as {
  _: (string | number)[];
  max?: string | number;
  ignore?: string;
  cache?: string;
  oldest?: string;
  tsv?: boolean;
};

const [selfID] = argv._ as string[];
const maxGenerations = Number(argv.max || Infinity);
if (Number.isNaN(maxGenerations)) {
  console.error('Invalid number for --max');
  process.exit(2);
}
const hasGenerationLimit = maxGenerations < Infinity;
const ignoreIDs = (argv.ignore || '').split(',').filter(Boolean);
const cacheMode = argv.cache || 'all';
const oldest = argv.oldest;
const logToTSV = argv.tsv;

if (!selfID) {
  console.error('Usage: node scripts/index.ts PERSON_ID [options]');
  process.exit(1);
}

if (logToTSV) {
  fs.writeFileSync(
    `./data/${selfID}.tsv`,
    'Generation\tID\tParents\tLifespan\tName\tInstances\tLocation\tOccupation\tBio\n'
  );
}

const { minDelay, maxDelay } = config;

const MAX_RETRIES = 3;
const RETRY_BASE_DELAY = 5000;

const icons = {
  cached: '💾',
  refreshed: '🔄',
  new: '✅',
};

const activity = {
  new: 0,
  cached: 0,
  refreshed: 0,
  generations: 0,
  deepest: '',
};

const db: Database = {};
const nearestGeneration = new Map<string, number>();
let aliases: ReadonlyMap<string, string> = new Map();
const remoteRequests = new AbortController();
const sessionExpiredMessage = 'FamilySearch session expired. Log in again and restart indexing.';
let sessionExpired = false;
let incomplete = false;

function useCacheOnly(): void {
  incomplete = true;
  remoteRequests.abort();
}

async function waitForNextRequest(milliseconds: number): Promise<void> {
  await delay(milliseconds, undefined, { signal: remoteRequests.signal }).catch((error: Error) => {
    if (error.name !== 'AbortError') throw error;
  });
}

async function fetchPerson(id: string): Promise<unknown> {
  for (let attempt = 0; attempt <= MAX_RETRIES && !remoteRequests.signal.aborted; attempt++) {
    try {
      return await fscget(`/platform/tree/persons/${id}`, remoteRequests.signal);
    } catch (cause) {
      if (remoteRequests.signal.aborted) return;
      const error = cause as Partial<FetchError> & { isAuthError?: boolean };
      if (error.isAuthError) {
        sessionExpired = true;
        useCacheOnly();
        return;
      }

      if (error.isTransient && attempt < MAX_RETRIES) {
        const retryDelay = RETRY_BASE_DELAY * Math.pow(2, attempt);
        console.log(`⚠️ ${error.code || 'Network error'} for ${id}, retrying in ${retryDelay / 1000}s (attempt ${attempt + 1}/${MAX_RETRIES})...`);
        await waitForNextRequest(retryDelay);
        continue;
      }

      const message = error.isNetworkError
        ? `Network error: ${error.code || error.message}`
        : `API error: ${error.errors?.[0]?.message || error.statusCode || 'Unknown'}`;
      incomplete = true;
      console.error(`❌ Failed to fetch ${id} after ${attempt + 1} attempts: ${message}`);
      return;
    }
  }
}

function readCachedPerson(file: string): Person | undefined {
  try {
    return json2person(JSON.parse(fs.readFileSync(file, 'utf8'))) ?? undefined;
  } catch (cause) {
    if (cause instanceof SyntaxError || (cause as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw cause;
  }
}

async function indexPerson(id: string, generation: number): Promise<Person | undefined> {
  const preferredId = aliases.get(id);
  const targetId = preferredId ?? id;
  const targetFile = resolveInside(PROVIDER_CACHE_DIR, `${requireFileId(targetId)}.json`);
  const fallbackFile = preferredId ? resolveInside(PROVIDER_CACHE_DIR, `${requireFileId(id)}.json`) : undefined;
  const readFile = fs.existsSync(targetFile)
    ? targetFile
    : (fallbackFile && fs.existsSync(fallbackFile) ? fallbackFile : targetFile);
  const cached = fs.existsSync(readFile);
  const refresh = !remoteRequests.signal.aborted && cacheMode === 'none';
  let person = cached && !refresh ? readCachedPerson(readFile) : undefined;
  const missingParents = cacheMode === 'complete' && person?.parents.filter(Boolean).length !== 2;
  let icon = icons.cached;

  if (!remoteRequests.signal.aborted && (refresh || !person || missingParents)) {
    const response = await fetchPerson(targetId);
    if (!remoteRequests.signal.aborted && response) {
      const fetchedPerson = json2person(response);
      if (fetchedPerson) {
        fs.writeFileSync(targetFile, JSON.stringify(response, null, 2));
        person = fetchedPerson;
        icon = cached ? icons.refreshed : icons.new;
        await waitForNextRequest(randInt(minDelay, maxDelay));
      } else {
        incomplete = true;
      }
    }
  }

  if (!person && refresh && cached) person = readCachedPerson(readFile);
  if (!person) {
    incomplete = true;
    console.log(`no person for ${id}`);
    return;
  }

  // Check if person is too old
  if (oldest) {
    const oldestYear =
      Number(String(oldest).replace('BC', '')) *
      (String(oldest).includes('BC') ? -1 : 1);
    const [birth] = (person.lifespan || '').split('-');
    let birthYear = Number.MAX_SAFE_INTEGER;
    if (birth) {
      birthYear =
        Number(birth.replace('BC', '')) * (birth.includes('BC') ? -1 : 1);
    }
    if (birthYear < oldestYear) {
      console.log(
        `skipping ${id} (${person.lifespan}) because it is older than ${oldest}...`
      );
      return;
    }
  }

  if (icon === icons.refreshed) activity.refreshed++;
  else if (icon === icons.new) activity.new++;
  else activity.cached++;

  db[id] = person;

  logPerson({ person: { ...db[id], id }, icon, generation, logToTSV, selfID });

  return person;
}

const getPerson = async (id: string, generation: number): Promise<void> => {
  if (generation > maxGenerations) return;
  if (generation > activity.generations) {
    activity.generations = generation;
    activity.deepest = id;
  }
  if (ignoreIDs.includes(id)) {
    console.log(`skipping ${id}...`);
    return;
  }
  const previousGeneration = nearestGeneration.get(id);
  if (previousGeneration !== undefined && (!hasGenerationLimit || generation >= previousGeneration)) {
    return;
  }
  nearestGeneration.set(id, generation);

  // A shorter route can bring these parents within the limit.
  const person = previousGeneration === undefined ? await indexPerson(id, generation) : db[id];
  if (!person) return;

  if (person.parents[0]) await getPerson(person.parents[0], generation + 1);
  if (person.parents[1]) await getPerson(person.parents[1], generation + 1);
};

const saveDB = async (): Promise<void> => {
  const fullTreeFile = `./data/db-${selfID}.json`;
  const refreshFullTree = hasGenerationLimit && fs.existsSync(fullTreeFile);
  const fileName = hasGenerationLimit && !refreshFullTree
    ? `./data/db-${selfID}-${maxGenerations}.json`
    : fullTreeFile;
  let database = db;
  if (refreshFullTree || (incomplete && fs.existsSync(fileName))) {
    // A capped refresh or incomplete traversal may not visit every saved person.
    const previous: Database = JSON.parse(fs.readFileSync(fileName, 'utf8'));
    database = { ...previous, ...db };
  }

  // Regenerate child links from the combined graph.
  for (const person of Object.values(database)) person.children = [];
  for (const [id, person] of Object.entries(database)) {
    for (const parentId of new Set(person.parents)) {
      if (parentId && database[parentId]) database[parentId].children.push(id);
    }
  }
  fs.writeFileSync(fileName, JSON.stringify(database, null, 2));

  // PostgreSQL is the sole derived query store; the JSON graph remains the source of truth.
  if (postgresWriter.isConfigured()) {
    await postgresWriter.rebuildDatabase({
      rootExternalId: selfID,
      database,
      canonicalIds: loadLegacyCanonicalIds(),
    });
  }

  console.log(
    `finished building ${fileName} with ${
      Object.keys(database).length
    } people, cached: ${activity.cached}, refreshed: ${
      activity.refreshed
    }, new: ${activity.new}, max generation: ${activity.generations} with ${
      activity.deepest
    }`
  );
};

process.on('SIGINT', useCacheOnly);

void (async () => {
  if (postgresWriter.isConfigured()) {
    await postgresWriter.init();
    aliases = await idMappingService.getFamilySearchAliases();
  }
  await getPerson(selfID, 0);
  if (Object.keys(db).length > 0) {
    await saveDB();
  } else if (!sessionExpired) {
    throw new Error('No people could be loaded. The existing tree was kept.');
  }

  if (sessionExpired) throw new Error(sessionExpiredMessage);
})().finally(async () => {
  await postgresWriter.close();
}).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
