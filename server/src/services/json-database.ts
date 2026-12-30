import { readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Database, DatabaseInfo, OnThisDayEvent, PersonWithId } from '@fsf/shared';
import { DATA_DIR } from '../utils/paths.ts';
import { parseYear } from '../utils/parseYear.ts';
import { getJsonTreeStats, matchesAnniversary, sortAnniversaries } from './database-stats.ts';
import { DatabaseNotFoundError } from './postgres-database.ts';

interface SnapshotFile {
  filename: string;
  filePath: string;
  isSample: boolean;
}

/** What listing and ID matching need, small enough to keep for every file. */
interface Summary {
  info: DatabaseInfo;
  canonicalRootId?: string;
}

interface Snapshot extends Summary {
  db: Database;
}

const ignoreMissing = (error: NodeJS.ErrnoException): undefined => {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
};

const summaryOf = (file: SnapshotFile, db: Database): Summary => {
  const id = file.filename.slice(3, -5);
  const parts = id.split('-');
  const possibleRoot = parts.slice(0, -1).join('-');
  const depth = parts.length > 2 && /^\d+$/.test(parts.at(-1)!) && db[possibleRoot] ? Number(parts.at(-1)) : undefined;
  const rootId = depth === undefined ? id : possibleRoot;
  return {
    info: { id, filename: file.filename, rootId, rootName: db[rootId]?.name,
      maxGenerations: depth, personCount: Object.keys(db).length, isSample: file.isSample },
    canonicalRootId: db[rootId]?.canonicalId,
  };
};

/** Cached graphs are shared, so individual people are copied before callers can edit them. */
const copyPerson = (person: Database[string], id: string): PersonWithId => ({ ...structuredClone(person), id });

/**
 * JSON snapshot reads, cached until a file's modification time or size changes.
 * `getDatabase` and `getAncestorsLimited` return cached records: treat them as read-only.
 */
export function createJsonDatabase(
  dataDir = DATA_DIR,
  samplesDir = path.resolve(import.meta.dirname, '../../../samples'),
  // A parsed graph takes several times its file size; the latest one is always kept.
  { maxGraphs = 6, maxGraphBytes = 256 * 1024 * 1024 } = {},
) {
  const aliases = new Map<string, string>();
  const graphs = new Map<string, { version: string; size: number; snapshot: Snapshot }>();
  const summaries = new Map<string, { version: string; summary: Summary }>();
  const loading = new Map<string, { version: string; snapshot: Promise<Snapshot | undefined> }>();

  const evict = (filePath: string) => {
    graphs.delete(filePath);
    summaries.delete(filePath);
    loading.delete(filePath);
  };
  const files = async (): Promise<SnapshotFile[]> => {
    const listed = await Promise.all([dataDir, samplesDir].map(async directory => {
      const names = await readdir(directory).catch(ignoreMissing) ?? [];
      return names.filter(name => /^db-[^.]+\.json$/.test(name)).map(name => ({
        filename: name, filePath: path.join(directory, name), isSample: directory === samplesDir,
      }));
    }));
    const all = listed.flat();
    const present = new Set(all.map(file => file.filePath));
    for (const filePath of summaries.keys()) if (!present.has(filePath)) evict(filePath);
    return all;
  };
  // Stat before reading: a file replaced in between is cached under the old version and reread next time.
  const versionOf = async (filePath: string) => {
    const stats = await stat(filePath).catch(ignoreMissing);
    if (!stats) evict(filePath);
    return stats && { version: `${stats.mtimeMs}:${stats.size}`, size: stats.size };
  };
  const remember = (filePath: string, version: string, size: number, snapshot: Snapshot) => {
    const { db: _db, ...summary } = snapshot;
    summaries.set(filePath, { version, summary });
    graphs.delete(filePath);
    graphs.set(filePath, { version, size, snapshot });
    let bytes = [...graphs.values()].reduce((total, graph) => total + graph.size, 0);
    for (const [oldest, graph] of graphs) {
      if (graphs.size === 1 || (graphs.size <= maxGraphs && bytes <= maxGraphBytes)) break;
      graphs.delete(oldest);
      bytes -= graph.size;
    }
  };
  /** Undefined means the file no longer exists. */
  const load = async (file: SnapshotFile): Promise<Snapshot | undefined> => {
    const { filePath } = file;
    const current = await versionOf(filePath);
    if (!current) return undefined;
    const { version, size } = current;
    const cached = graphs.get(filePath);
    if (cached?.version === version) {
      remember(filePath, version, size, cached.snapshot);
      return cached.snapshot;
    }
    const pending = loading.get(filePath);
    if (pending?.version === version) return pending.snapshot;
    graphs.delete(filePath); // Release a stale graph before parsing its replacement.
    const snapshot: Promise<Snapshot | undefined> = readFile(filePath, 'utf8').then(text => {
      const db: Database = JSON.parse(text);
      const value = { ...summaryOf(file, db), db };
      // A delete or newer version supersedes this load, which must not repopulate the cache.
      if (loading.get(filePath)?.snapshot === snapshot) remember(filePath, version, size, value);
      return value;
    }, ignoreMissing).finally(() => {
      if (loading.get(filePath)?.snapshot === snapshot) loading.delete(filePath);
    });
    loading.set(filePath, { version, snapshot });
    return snapshot;
  };
  const summarize = async (file: SnapshotFile): Promise<Summary | undefined> => {
    const current = await versionOf(file.filePath);
    const cached = summaries.get(file.filePath);
    return current && cached?.version === current.version ? cached.summary : load(file);
  };
  const find = async (id: string) => {
    const all = await files();
    const alias = aliases.get(id) ?? id;
    const exact = all.find(file => file.filename === `db-${alias}.json`);
    if (exact) return exact;
    // One file at a time, so a cold scan never holds more than the cache allows.
    for (const file of all) {
      const summary = await summarize(file);
      if (summary && (summary.info.rootId === alias || summary.canonicalRootId === id)) return file;
    }
    return undefined;
  };
  const open = async (id: string): Promise<Snapshot> => {
    const file = await find(id);
    const snapshot = file && await load(file);
    if (!snapshot) throw new DatabaseNotFoundError(`Database ${id} not found`);
    return snapshot;
  };
  const getDatabase = async (id: string): Promise<Database> => (await open(id)).db;
  const getDatabaseInfo = async (id: string): Promise<DatabaseInfo> => {
    const file = await find(id);
    const summary = file && await summarize(file);
    if (!summary) throw new DatabaseNotFoundError(`Database ${id} not found`);
    return { ...summary.info };
  };
  const findPersonId = (db: Database, personId: string) =>
    db[personId] ? personId : Object.keys(db).find(key => db[key].canonicalId === personId || key === aliases.get(personId));
  const getPerson = async (dbId: string, personId: string): Promise<PersonWithId | null> => {
    const db = await getDatabase(dbId);
    const id = findPersonId(db, personId);
    return id ? copyPerson(db[id], id) : null;
  };
  const assertNotSample = (id: string, file: SnapshotFile | undefined) => {
    if (file?.isSample) throw new Error(`Cannot delete sample database ${id}`);
  };
  return {
    rememberInfo(value: DatabaseInfo, requestedId = value.id): void {
      if (!value.rootExternalId) return;
      aliases.set(value.id, value.rootExternalId);
      aliases.set(value.rootId, value.rootExternalId);
      aliases.set(requestedId, value.rootExternalId);
    },
    rememberPerson(value: PersonWithId): void {
      if (value.externalId) aliases.set(value.id, value.externalId);
    },
    resolveDbId: async (id: string): Promise<string | null> => id,
    async listDatabases(): Promise<DatabaseInfo[]> {
      const results = new Map<string, DatabaseInfo>();
      for (const file of await files()) {
        const value = (await summarize(file))?.info;
        if (value && !results.has(value.id)) results.set(value.id, { ...value });
      }
      return [...results.values()];
    },
    getDatabaseInfo,
    getDatabase,
    getPerson,
    async getPersonsBatch(ids: string[], dbId?: string): Promise<PersonWithId[]> {
      if (!ids.length) return [];
      if (dbId !== undefined) {
        const db = await getDatabase(dbId);
        const unresolved = new Set(ids.filter(id => !Object.hasOwn(db, id)));
        const canonicalKeys = new Map<string, string>();
        if (unresolved.size) {
          for (const key in db) {
            if (!Object.hasOwn(db, key)) continue;
            const { canonicalId } = db[key];
            if (canonicalId && unresolved.delete(canonicalId)) canonicalKeys.set(canonicalId, key);
            if (!unresolved.size) break;
          }
        }
        return ids.flatMap(id => {
          const key = Object.hasOwn(db, id) ? id : canonicalKeys.get(id) ?? aliases.get(id);
          return key && Object.hasOwn(db, key) ? [copyPerson(db[key], id)] : [];
        });
      }
      const requested = new Set(ids);
      const found = new Map<string, Database[string]>();
      for (const file of await files()) {
        for (const [id, person] of Object.entries((await load(file))?.db ?? {})) {
          for (const key of [id, person.canonicalId]) {
            if (key && requested.has(key) && !found.has(key)) found.set(key, person);
          }
        }
      }
      return ids.flatMap(id => found.has(id) ? [copyPerson(found.get(id)!, id)] : []);
    },
    async listPersons(dbId: string, options?: { page?: number; limit?: number }): Promise<{ persons: PersonWithId[]; total: number }> {
      const db = await getDatabase(dbId);
      const ids = Object.keys(db);
      const limit = options?.limit ?? 100;
      const offset = ((options?.page ?? 1) - 1) * limit;
      return { persons: ids.slice(offset, offset + limit).map(id => copyPerson(db[id], id)), total: ids.length };
    },
    async personExists(dbId: string, personId: string): Promise<boolean> {
      return Boolean(await getPerson(dbId, personId));
    },
    async isRoot(personId: string): Promise<boolean> {
      return Boolean(await find(personId));
    },
    async getAncestorsLimited(dbId: string, personId: string, depth: number): Promise<Database> {
      const db = await getDatabase(dbId);
      const rootId = findPersonId(db, personId);
      if (!rootId) return {};
      const result: Database = {};
      const queue = [{ id: rootId, generation: 0 }];
      for (let cursor = 0; cursor < queue.length; cursor++) {
        const { id, generation } = queue[cursor];
        if (!db[id] || result[id]) continue;
        result[id] = db[id];
        if (generation < depth) for (const parent of db[id].parents ?? []) if (parent) queue.push({ id: parent, generation: generation + 1 });
      }
      return result;
    },
    async assertDeletable(id: string): Promise<void> {
      assertNotSample(id, await find(id));
    },
    async deleteDatabase(id: string): Promise<void> {
      const file = await find(id);
      assertNotSample(id, file);
      if (!file) return;
      await rm(file.filePath, { force: true });
      evict(file.filePath);
    },
    async getTreeStats(id: string) {
      const { db, info } = await open(id);
      return getJsonTreeStats(db, info.rootId);
    },
    async getOnThisDay(id: string, month: number, day: number): Promise<OnThisDayEvent[]> {
      const db = await getDatabase(id);
      const events: OnThisDayEvent[] = [];
      for (const [personId, person] of Object.entries(db)) {
        for (const eventType of ['birth', 'death'] as const) {
          const event = person[eventType];
          if (!event?.date || !matchesAnniversary(event.date, month, day)) continue;
          events.push({ personId, displayName: person.name, gender: person.gender, eventType,
            dateOriginal: event.date, year: parseYear(event.dateFormal ?? event.date), place: event.place, hasPhoto: false });
        }
      }
      return sortAnniversaries(events);
    },
  };
}
