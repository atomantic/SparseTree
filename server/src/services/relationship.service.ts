import { postgresService, type createPostgresService } from '../db/postgres.service.js';
import { createIdMappingService } from './id-mapping.service.js';

interface ProviderParent {
  externalId: string;
  name?: string;
  role: 'father' | 'mother';
  url?: string;
}

/** Imported parents, their identities, family edges, and tree memberships commit together. */
export function createRelationshipService(store: ReturnType<typeof createPostgresService> = postgresService) {
  const identities = createIdMappingService(store);
  const linkProviderParents = (childId: string, source: string, parents: ProviderParent[]) =>
    store.transaction(async tx => {
      if (parents.length === 0) return [];

      // Match manual linking's lock order and serialize the count refresh per tree.
      await tx.run(
        `SELECT info.db_id
         FROM database_info AS info
         JOIN database_membership AS child ON child.db_id = info.db_id
         WHERE child.person_id = @childId
         ORDER BY info.db_id
         FOR UPDATE OF info`,
        { childId },
      );

      const linked: Array<ProviderParent & { personId: string }> = [];
      // All callers acquire shared external identities in a stable order.
      for (const parent of [...parents].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
        const personId = await identities.getOrCreateCanonicalId(source, parent.externalId,
          parent.name || `Unknown ${parent.role}`, {
            gender: parent.role === 'father' ? 'male' : 'female', url: parent.url,
          }, tx);
        await identities.registerExternalId(personId, source, parent.externalId, { url: parent.url }, tx);
        await tx.run(
          `INSERT INTO parent_edge (child_id, parent_id, parent_role, source)
           VALUES (@childId, @personId, @role, @source) ON CONFLICT (child_id, parent_id) DO NOTHING`,
          { childId, personId, role: parent.role, source },
        );
        linked.push({ ...parent, personId });
      }
      const inserted = await tx.queryAll<{ db_id: string }>(
        `INSERT INTO database_membership (db_id, person_id, generation)
         SELECT child.db_id, parent.id, child.generation + 1
         FROM database_membership AS child
         CROSS JOIN unnest(@parentIds::text[]) AS parent(id)
         WHERE child.person_id = @childId
         ORDER BY child.db_id, parent.id
         ON CONFLICT (db_id, person_id) DO NOTHING
         RETURNING db_id`,
        { childId, parentIds: linked.map(parent => parent.personId) },
      );
      if (inserted.length > 0) await tx.run(
        `UPDATE database_info AS info
         SET person_count = (SELECT COUNT(*) FROM database_membership WHERE db_id = info.db_id)
         WHERE info.db_id = ANY(@treeIds::text[])`,
        { treeIds: inserted.map(row => row.db_id) },
      );
      return linked;
    });
  return { linkProviderParents };
}

export const relationshipService = createRelationshipService();
