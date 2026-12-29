import type { PathResult, PersonWithId } from '@fsf/shared';
import { postgresService } from '../db/postgres.service.js';
import { idMappingService } from './id-mapping.service.js';
import { batchFetchPersons } from '../utils/batchFetchPersons.js';

type AncestryMap = Map<string, { parent: string; depth: number }>;

/**
 * Build ancestry map for a person using iterative BFS
 * Returns map of ancestor_id -> { parent: who_led_here, depth }
 */
async function buildAncestryMap(
  startId: string,
  maxDepth = 100
): Promise<AncestryMap> {
  const ancestors: AncestryMap = new Map();
  ancestors.set(startId, { parent: '', depth: 0 });

  const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    if (current.depth >= maxDepth) continue;

    const parents = await postgresService.queryAll<{ parent_id: string }>(
      'SELECT parent_id FROM parent_edge WHERE child_id = @id ORDER BY id',
      { id: current.id }
    );

    for (const p of parents) {
      if (!ancestors.has(p.parent_id)) {
        ancestors.set(p.parent_id, { parent: current.id, depth: current.depth + 1 });
        queue.push({ id: p.parent_id, depth: current.depth + 1 });
      }
    }
  }

  return ancestors;
}

function buildSimplePath(
  ancestorId: string,
  sourceAncestors: AncestryMap,
  targetAncestors: AncestryMap,
): string[] | null {
  // The BFS links always lead toward the start and cannot cycle.
  const sourceLine = new Set<string>();
  for (let id: string | undefined = ancestorId; id; id = sourceAncestors.get(id)?.parent) {
    sourceLine.add(id);
  }

  const targetLine: string[] = [];
  for (let id = targetAncestors.get(ancestorId)?.parent; id; id = targetAncestors.get(id)?.parent) {
    if (sourceLine.has(id)) return null;
    targetLine.push(id);
  }

  return [...sourceLine].reverse().concat(targetLine);
}

/**
 * Find path between two people by finding common ancestors
 * Returns the shortest or longest path without repeated people
 */
async function findPathViaCommonAncestor(
  sourceId: string,
  targetId: string,
  preferLongest = false
): Promise<string[] | null> {
  // Build ancestry maps for both people
  const sourceAncestors = await buildAncestryMap(sourceId);
  const targetAncestors = await buildAncestryMap(targetId);

  // Find common ancestors
  const commonAncestors: Array<{ id: string; totalDepth: number }> = [];
  for (const [ancestorId, sourceInfo] of sourceAncestors) {
    if (targetAncestors.has(ancestorId)) {
      const targetInfo = targetAncestors.get(ancestorId)!;
      commonAncestors.push({
        id: ancestorId,
        totalDepth: sourceInfo.depth + targetInfo.depth,
      });
    }
  }

  // Sort by total path length
  commonAncestors.sort((a, b) =>
    preferLongest ? b.totalDepth - a.totalDepth : a.totalDepth - b.totalDepth
  );

  for (const { id } of commonAncestors) {
    const path = buildSimplePath(id, sourceAncestors, targetAncestors);
    if (path) return path;
  }

  return null;
}

/**
 * Find a random path between two people
 */
async function findRandomPath(sourceId: string, targetId: string): Promise<string[] | null> {
  const sourceAncestors = await buildAncestryMap(sourceId);
  const targetAncestors = await buildAncestryMap(targetId);

  const eligibleAncestors = [...sourceAncestors.keys()].filter(id =>
    targetAncestors.has(id) && buildSimplePath(id, sourceAncestors, targetAncestors) !== null
  );
  if (eligibleAncestors.length === 0) return null;

  const chosenAncestor = eligibleAncestors[Math.floor(Math.random() * eligibleAncestors.length)];
  return buildSimplePath(chosenAncestor, sourceAncestors, targetAncestors);
}

/**
 * Convert path of canonical IDs to PersonWithId array
 */
async function buildPathResult(
  pathCanonicalIds: string[],
  method: 'shortest' | 'longest' | 'random'
): Promise<PathResult> {
  const personData = await batchFetchPersons(pathCanonicalIds);

  const path: PersonWithId[] = pathCanonicalIds.map(id => {
    const data = personData.get(id);
    return {
      id,
      name: data?.name || id,
      lifespan: data?.lifespan || '',
      living: false,
      parents: [],
      children: [],
    };
  });

  return {
    path,
    length: path.length - 1,
    method,
  };
}

export const pathService = {
  async findPath(
    dbId: string,
    source: string,
    target: string,
    method: 'shortest' | 'longest' | 'random'
  ): Promise<PathResult> {
    // Resolve IDs to canonical ULIDs
    const sourceCanonical = await idMappingService.resolveId(source, 'familysearch') || source;
    const targetCanonical = await idMappingService.resolveId(target, 'familysearch') || target;

    // Check if source and target exist
    const sourceExists = await postgresService.queryOne<{ person_id: string }>(
      'SELECT person_id FROM person WHERE person_id = @id',
      { id: sourceCanonical }
    );
    const targetExists = await postgresService.queryOne<{ person_id: string }>(
      'SELECT person_id FROM person WHERE person_id = @id',
      { id: targetCanonical }
    );

    if (!sourceExists) {
      throw new Error(`Source person ${source} not found in database`);
    }
    if (!targetExists) {
      throw new Error(`Target person ${target} not found in database`);
    }

    let pathIds: string[] | null = null;

    switch (method) {
      case 'shortest':
        pathIds = await findPathViaCommonAncestor(sourceCanonical, targetCanonical, false);
        break;
      case 'longest':
        pathIds = await findPathViaCommonAncestor(sourceCanonical, targetCanonical, true);
        break;
      case 'random':
        pathIds = await findRandomPath(sourceCanonical, targetCanonical);
        break;
    }

    if (!pathIds || pathIds.length === 0) {
      return { path: [], length: 0, method };
    }

    return await buildPathResult(pathIds, method);
  },

  /**
   * Find all ancestors of a person up to a certain depth
   */
  async findAncestors(
    _dbId: string,
    personId: string,
    maxDepth: number = 10
  ): Promise<{ id: string; depth: number }[]> {
    const canonicalId = await idMappingService.resolveId(personId, 'familysearch') || personId;

    // Use iterative BFS for ancestors
    const ancestors: { id: string; depth: number }[] = [];
    const visited = new Set<string>([canonicalId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: canonicalId, depth: 0 }];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      if (current.depth >= maxDepth) continue;

      const parents = await postgresService.queryAll<{ parent_id: string }>(
        'SELECT parent_id FROM parent_edge WHERE child_id = @id ORDER BY id',
        { id: current.id }
      );

      for (const p of parents) {
        if (!visited.has(p.parent_id)) {
          visited.add(p.parent_id);
          ancestors.push({ id: p.parent_id, depth: current.depth + 1 });
          queue.push({ id: p.parent_id, depth: current.depth + 1 });
        }
      }
    }

    return ancestors;
  },

  /**
   * Find all descendants of a person up to a certain depth
   */
  async findDescendants(
    _dbId: string,
    personId: string,
    maxDepth: number = 10
  ): Promise<{ id: string; depth: number }[]> {
    const canonicalId = await idMappingService.resolveId(personId, 'familysearch') || personId;

    // Use iterative BFS for descendants
    const descendants: { id: string; depth: number }[] = [];
    const visited = new Set<string>([canonicalId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: canonicalId, depth: 0 }];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      if (current.depth >= maxDepth) continue;

      const children = await postgresService.queryAll<{ child_id: string }>(
        'SELECT child_id FROM parent_edge WHERE parent_id = @id ORDER BY id',
        { id: current.id }
      );

      for (const c of children) {
        if (!visited.has(c.child_id)) {
          visited.add(c.child_id);
          descendants.push({ id: c.child_id, depth: current.depth + 1 });
          queue.push({ id: c.child_id, depth: current.depth + 1 });
        }
      }
    }

    return descendants;
  },
};
