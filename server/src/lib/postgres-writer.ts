/**
 * PostgreSQL writer for the rebuildable Layer 2 query store.
 *
 * A complete person graph is synchronized in one transaction. JSON remains
 * authoritative; provider-owned rows are upserted/pruned while local rows such
 * as overrides and media keep their foreign keys because canonical person IDs
 * are reused from external_identity on every rebuild.
 */

import type { QueryResultRow } from 'pg';
import { postgresService } from '../db/postgres.service.ts';
import {
  resolvePersonIds,
  syncPeople,
  type ExistingIdentityRow,
} from './postgres-person-sync.ts';
import type {
  PostgresRebuildOptions,
  PostgresRebuildResult,
  PostgresTransaction,
  PostgresWriterService,
  WritableDatabase,
  WritablePerson,
} from './postgres-writer.types.ts';

export type {
  PostgresRebuildOptions,
  PostgresRebuildResult,
} from './postgres-writer.types.ts';

const FAMILYSEARCH_SOURCE = 'familysearch';

export async function lockPostgresRebuild(tx: PostgresTransaction): Promise<void> {
  await tx.run('SELECT pg_advisory_xact_lock(hashtext(@lockName))', { lockName: 'sparsetree:json-rebuild' });
}

/** GEDCOM xrefs such as `1` repeat across files, so scope them to the database. */
function prefixGedcomId(databaseId: string, id: string): string {
  const prefix = `${databaseId}:`;
  return id.startsWith(prefix) ? id : `${prefix}${id}`;
}

function prefixGedcomGraph(
  databaseId: string,
  rootExternalId: string,
  database: WritableDatabase,
): { rootExternalId: string; database: WritableDatabase } {
  const mapId = (id: string | null): string | null => (id ? prefixGedcomId(databaseId, id) : id);
  const prefixed: WritableDatabase = {};
  for (const [externalId, person] of Object.entries(database)) {
    prefixed[prefixGedcomId(databaseId, externalId)] = {
      ...person,
      parents: person.parents.map(mapId),
      children: person.children.map((id) => prefixGedcomId(databaseId, id)),
      spouses: person.spouses?.map((id) => prefixGedcomId(databaseId, id)),
    };
  }
  return { rootExternalId: prefixGedcomId(databaseId, rootExternalId), database: prefixed };
}

interface ExistingParentEdgeRow extends QueryResultRow {
  id: string;
  child_id: string;
  parent_id: string;
}

interface ExistingSpouseEdgeRow extends QueryResultRow {
  id: string;
  person1_id: string;
  person2_id: string;
}

interface RankedIdentityRow extends ExistingIdentityRow {
  confidence: number | null;
}

function calculateGenerations(rootExternalId: string, database: WritableDatabase): Map<string, number> {
  const generations = new Map<string, number>();
  const queue: Array<{ externalId: string; generation: number }> = [
    { externalId: rootExternalId, generation: 0 },
  ];

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const { externalId, generation } = queue[cursor];
    if (generations.has(externalId) || !database[externalId]) continue;
    generations.set(externalId, generation);
    for (const parentId of database[externalId].parents) {
      if (parentId && database[parentId] && !generations.has(parentId)) {
        queue.push({ externalId: parentId, generation: generation + 1 });
      }
    }
  }

  return generations;
}

async function syncRelationships(
  tx: PostgresTransaction,
  database: WritableDatabase,
  personIds: Map<string, string>,
  source: string,
): Promise<{ parentEdgeCount: number; spouseEdgeCount: number }> {
  const canonicalIds = [...personIds.values()];
  const parentEdges = new Map<string, { childId: string; parentId: string; parentRole: string }>();
  const spouseEdges = new Map<string, { person1Id: string; person2Id: string }>();

  for (const [externalId, person] of Object.entries(database)) {
    const childId = personIds.get(externalId)!;
    for (const [index, parentExternalId] of person.parents.entries()) {
      const parentId = parentExternalId ? personIds.get(parentExternalId) : undefined;
      if (!parentId || parentId === childId) continue;
      const parentRole = index === 0 ? 'father' : index === 1 ? 'mother' : 'parent';
      parentEdges.set(`${childId}:${parentId}`, { childId, parentId, parentRole });
    }

    for (const spouseExternalId of person.spouses ?? []) {
      const spouseId = personIds.get(spouseExternalId);
      if (!spouseId || spouseId === childId) continue;
      const [person1Id, person2Id] = childId < spouseId
        ? [childId, spouseId]
        : [spouseId, childId];
      spouseEdges.set(`${person1Id}:${person2Id}`, { person1Id, person2Id });
    }
  }

  const removedEdges = await tx.queryAll<{ entity_type: 'parent_edge' | 'spouse_edge'; entity_id: string }>(
    `SELECT entity_type, entity_id
     FROM local_override
     WHERE field_name = 'removed' AND (
       (entity_type = 'parent_edge' AND entity_id = ANY(@parentKeys::text[]))
       OR (entity_type = 'spouse_edge' AND entity_id = ANY(@spouseKeys::text[]))
     )`,
    { parentKeys: [...parentEdges.keys()], spouseKeys: [...spouseEdges.keys()] },
  );
  for (const { entity_type, entity_id } of removedEdges) {
    (entity_type === 'parent_edge' ? parentEdges : spouseEdges).delete(entity_id);
  }

  // Reconcile only relationships fully represented by this graph. An edge to
  // a person outside a shallow rebuild may belong to another database view.
  const existingParents = await tx.queryAll<ExistingParentEdgeRow>(
    `SELECT id::text, child_id, parent_id
     FROM parent_edge
     WHERE source = @source
       AND child_id = ANY(@personIds::text[])
       AND parent_id = ANY(@personIds::text[])`,
    { source, personIds: canonicalIds }
  );
  for (const edge of parentEdges.values()) {
    await tx.run(
      `INSERT INTO parent_edge (child_id, parent_id, parent_role, confidence, source)
       VALUES (@childId, @parentId, @parentRole, 1.0, @source)
       ON CONFLICT (child_id, parent_id) DO UPDATE SET
         parent_role = EXCLUDED.parent_role,
         confidence = EXCLUDED.confidence,
         source = EXCLUDED.source
       WHERE parent_edge.source IS NULL OR parent_edge.source = EXCLUDED.source`,
      { ...edge, source }
    );
  }
  const staleParentIds = existingParents
    .filter((row) => !parentEdges.has(`${row.child_id}:${row.parent_id}`))
    .map((row) => row.id);
  if (staleParentIds.length > 0) {
    await tx.run('DELETE FROM parent_edge WHERE id = ANY(@ids::bigint[])', { ids: staleParentIds });
  }

  const existingSpouses = await tx.queryAll<ExistingSpouseEdgeRow>(
    `SELECT id::text, person1_id, person2_id
     FROM spouse_edge
     WHERE source = @source
       AND person1_id = ANY(@personIds::text[])
       AND person2_id = ANY(@personIds::text[])`,
    { source, personIds: canonicalIds }
  );
  for (const edge of spouseEdges.values()) {
    await tx.run(
      `INSERT INTO spouse_edge (person1_id, person2_id, confidence, source)
       VALUES (@person1Id, @person2Id, 1.0, @source)
       ON CONFLICT (person1_id, person2_id) DO UPDATE SET
         confidence = EXCLUDED.confidence,
         source = EXCLUDED.source
       WHERE spouse_edge.source IS NULL OR spouse_edge.source = EXCLUDED.source`,
      { ...edge, source }
    );
  }
  const staleSpouseIds = existingSpouses
    .filter((row) => !spouseEdges.has(`${row.person1_id}:${row.person2_id}`))
    .map((row) => row.id);
  if (staleSpouseIds.length > 0) {
    await tx.run('DELETE FROM spouse_edge WHERE id = ANY(@ids::bigint[])', { ids: staleSpouseIds });
  }

  return {
    parentEdgeCount: parentEdges.size,
    spouseEdgeCount: spouseEdges.size,
  };
}

async function syncDatabaseMembership(
  tx: PostgresTransaction,
  databaseId: string,
  rootPersonId: string,
  rootPerson: WritablePerson,
  personIds: Map<string, string>,
  generations: Map<string, number>,
  isSample: boolean,
  source: string,
): Promise<void> {
  const personGenerations = new Map<string, number>();
  for (const [externalId, generation] of generations) {
    const personId = personIds.get(externalId)!;
    personGenerations.set(personId, Math.min(personGenerations.get(personId) ?? Infinity, generation));
  }
  let actualMaxGeneration = 0;
  for (const generation of personGenerations.values()) {
    actualMaxGeneration = Math.max(actualMaxGeneration, generation);
  }
  await tx.run(
    `INSERT INTO database_info (
       db_id, root_id, root_name, source_provider, max_generations,
       is_sample, updated_at
     ) VALUES (
       @databaseId, @rootPersonId, @rootName, @source,
       @maxGenerations, @isSample, CURRENT_TIMESTAMP
     )
     ON CONFLICT (db_id) DO UPDATE SET
       root_id = EXCLUDED.root_id,
       root_name = EXCLUDED.root_name,
       source_provider = EXCLUDED.source_provider,
       max_generations = EXCLUDED.max_generations,
       is_sample = EXCLUDED.is_sample,
       updated_at = CURRENT_TIMESTAMP`,
    {
      databaseId,
      rootPersonId,
      rootName: rootPerson.name,
      source,
      maxGenerations: actualMaxGeneration,
      isSample,
    }
  );

  for (const personId of new Set(personIds.values())) {
    await tx.run(
      `INSERT INTO database_membership (db_id, person_id, is_root, generation)
       VALUES (@databaseId, @personId, @isRoot, @generation)
       ON CONFLICT (db_id, person_id) DO UPDATE SET
         is_root = EXCLUDED.is_root,
         generation = EXCLUDED.generation`,
      {
        databaseId,
        personId,
        isRoot: personId === rootPersonId,
        generation: personGenerations.get(personId) ?? 0,
      }
    );
  }

  // Walk both ways along relationships from other sources, staying within
  // this tree's membership. UNION visits each person only once, even in cycles.
  await tx.run(
    `WITH RECURSIVE retained(person_id) AS (
       SELECT unnest(@personIds::text[])
       UNION
       SELECT related.person_id
       FROM retained
       CROSS JOIN LATERAL (
         SELECT parent_id AS person_id FROM parent_edge
         WHERE child_id = retained.person_id AND source <> @source
         UNION ALL
         SELECT child_id FROM parent_edge
         WHERE parent_id = retained.person_id AND source <> @source
         UNION ALL
         SELECT person2_id FROM spouse_edge
         WHERE person1_id = retained.person_id AND source <> @source
         UNION ALL
         SELECT person1_id FROM spouse_edge
         WHERE person2_id = retained.person_id AND source <> @source
       ) AS related
       JOIN database_membership AS member
         ON member.db_id = @databaseId AND member.person_id = related.person_id
     )
     DELETE FROM database_membership AS member
     WHERE member.db_id = @databaseId
       AND NOT EXISTS (SELECT 1 FROM retained WHERE retained.person_id = member.person_id)`,
    { databaseId, personIds: [...personIds.values()], source }
  );

  await tx.run(
    `UPDATE database_membership SET is_root = FALSE
     WHERE db_id = @databaseId AND is_root AND person_id <> @rootPersonId`,
    { databaseId, rootPersonId }
  );
  await tx.run(
    `UPDATE database_info
     SET person_count = (SELECT COUNT(*) FROM database_membership WHERE db_id = @databaseId)
     WHERE db_id = @databaseId`,
    { databaseId }
  );
}

export function createPostgresWriter(service: PostgresWriterService = postgresService) {
  const isConfigured = (): boolean => service.isConfigured();

  const databaseExists = async (dbId: string): Promise<boolean> => {
    await service.initDb();
    const row = await service.queryOne('SELECT 1 FROM database_info WHERE db_id = @dbId', { dbId });
    return row !== undefined;
  };

  const rebuildDatabase = async ({
    rootExternalId: requestedRootExternalId,
    database: inputDatabase,
    databaseId: requestedDatabaseId,
    canonicalIds,
    isSample = false,
    source = FAMILYSEARCH_SOURCE,
  }: PostgresRebuildOptions): Promise<PostgresRebuildResult> => {
    let database = inputDatabase as WritableDatabase;
    let rootExternalId = requestedRootExternalId;
    if (source === 'gedcom') {
      if (!requestedDatabaseId) {
        throw new Error('Cannot rebuild a GEDCOM tree without a database id');
      }
      ({ database, rootExternalId } = prefixGedcomGraph(requestedDatabaseId, rootExternalId, database));
    }
    const externalIds = Object.keys(database);
    const rootPerson = database[rootExternalId];
    if (!rootPerson) {
      throw new Error(`Cannot rebuild PostgreSQL: root ${rootExternalId} is missing from the JSON graph`);
    }
    if (!isConfigured()) {
      throw new Error('PostgreSQL is not configured; set DATABASE_URL before rebuilding the query store');
    }

    await service.initDb();
    return service.transaction(async (tx) => {
      // Natural-key rows such as provider claims/events predate dedicated
      // uniqueness constraints. Serialize rebuilds so two processes cannot
      // both observe an empty key and mint different ULIDs for the same fact.
      await lockPostgresRebuild(tx);
      const existingIdentities = await tx.queryAll<RankedIdentityRow>(
        `SELECT external_id, person_id, confidence
         FROM external_identity
         WHERE source = @source AND external_id = ANY(@externalIds::text[])
         ORDER BY confidence ASC NULLS FIRST, id`,
        { source, externalIds }
      );
      const personIds = resolvePersonIds(externalIds, existingIdentities, canonicalIds);
      const rootPersonId = personIds.get(rootExternalId)!;
      const databaseId = requestedDatabaseId ?? rootPersonId;
      const generations = calculateGenerations(rootExternalId, database);

      // When both aliases occur in the graph, the surviving profile supplies the person facts.
      const preferred = new Map(existingIdentities.map(row => [row.person_id, row]));
      const aliases = new Set(existingIdentities.filter(row => source === FAMILYSEARCH_SOURCE
        && (row.confidence ?? 0) < (preferred.get(row.person_id)?.confidence ?? 0)).map(row => row.external_id));
      await syncPeople(tx, externalIds.filter(id => !aliases.has(id)), database, personIds, source);
      const relationshipCounts = await syncRelationships(tx, database, personIds, source);
      await syncDatabaseMembership(
        tx,
        databaseId,
        rootPersonId,
        aliases.has(rootExternalId) ? database[preferred.get(rootPersonId)!.external_id] : rootPerson,
        personIds,
        generations,
        isSample,
        source,
      );

      return {
        databaseId,
        rootPersonId,
        personIds,
        personCount: new Set(personIds.values()).size,
        ...relationshipCounts,
      };
    });
  };

  return {
    isConfigured,
    databaseExists,
    init: service.initDb,
    close: service.closeDb,
    rebuildDatabase,
  };
}

export const postgresWriter = createPostgresWriter();
