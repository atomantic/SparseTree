import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from '@fsf/shared';
import { json2person } from './familysearch/transformer.js';

export interface JsonTreeLoadOptions {
  rootExternalId: string;
  personDir?: string;
  maxGenerations?: number;
  fallback?: Database;
}

export interface JsonTreeLoadResult {
  database: Database;
  missingPersonIds: string[];
}

/**
 * Rebuild an ancestor graph from the FamilySearch cache and any saved records.
 * Source files are read-only; child links are derived on the in-memory graph.
 */
export async function loadFamilySearchTreeFromJson({
  rootExternalId,
  personDir = path.resolve('data/provider-cache/familysearch'),
  maxGenerations = Infinity,
  fallback,
}: JsonTreeLoadOptions): Promise<JsonTreeLoadResult> {
  const database: Database = {};
  const missingPersonIds: string[] = [];
  const visited = new Set<string>();
  const queue: Array<{ externalId: string; generation: number }> = [
    { externalId: rootExternalId, generation: 0 },
  ];

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const { externalId, generation } = queue[cursor];
    if (visited.has(externalId) || generation > maxGenerations) continue;
    visited.add(externalId);

    const sourcePath = path.join(personDir, `${externalId}.json`);
    const source = await readFile(sourcePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (source === undefined) missingPersonIds.push(externalId);
    const cached = source === undefined ? undefined : json2person(JSON.parse(source));
    const saved = fallback && Object.hasOwn(fallback, externalId) ? fallback[externalId] : undefined;
    const person = cached ?? (saved && { ...saved, children: [] });
    if (!person) continue;
    database[externalId] = person;

    if (generation === maxGenerations) continue;
    for (const parentId of person.parents) {
      if (parentId && !visited.has(parentId)) {
        queue.push({ externalId: parentId, generation: generation + 1 });
      }
    }
  }

  for (const [childId, person] of Object.entries(database)) {
    for (const parentId of person.parents) {
      const parent = parentId ? database[parentId] : undefined;
      if (parent && !parent.children.includes(childId)) parent.children.push(childId);
    }
  }

  return { database, missingPersonIds };
}
