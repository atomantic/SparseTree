import { postgresService, type createPostgresService } from '../db/postgres.service.ts';
import { createIdMappingService } from './id-mapping.service.ts';
import { namesMatch } from '../utils/normalizeName.ts';

interface ProviderParent {
  externalId: string;
  name?: string;
  role: 'father' | 'mother';
  url?: string;
}

type ProviderParentResult = ProviderParent & (
  { status: 'created' | 'registered'; personId: string } | { status: 'skipped' }
);

/** Imported parents, their identities, family edges, and tree memberships commit together. */
export function createRelationshipService(store: ReturnType<typeof createPostgresService> = postgresService) {
  const identities = createIdMappingService(store);
  const linkProviderParents = (
    childId: string, source: string, parents: ProviderParent[], options?: { registerMatchingParents?: boolean },
  ) =>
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

      // A child may be outside every tree. Serialize the role check even then.
      await tx.run('SELECT person_id FROM person WHERE person_id = @childId FOR NO KEY UPDATE', { childId });

      const results: ProviderParentResult[] = [];
      const addedParentIds: string[] = [];
      // All callers acquire shared external identities in a stable order.
      for (const parent of [...parents].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
        const existing = await tx.queryAll<{ person_id: string; display_name: string }>(
          `SELECT person.person_id, person.display_name
           FROM parent_edge JOIN person ON person.person_id = parent_edge.parent_id
           WHERE parent_edge.child_id = @childId AND parent_edge.parent_role = @role`,
          { childId, role: parent.role },
        );
        if (existing.length > 0) {
          const match = existing[0];
          const registered = options?.registerMatchingParents && existing.length === 1
            && parent.name && namesMatch(match.display_name, parent.name)
            && await identities.registerMissingExternalId(match.person_id, source, parent.externalId, parent.url, tx);
          results.push(registered ? { ...parent, status: 'registered', personId: match.person_id } : { ...parent, status: 'skipped' });
          continue;
        }

        const personId = await identities.getOrCreateCanonicalId(source, parent.externalId,
          parent.name || `Unknown ${parent.role}`, {
            gender: parent.role === 'father' ? 'male' : 'female', url: parent.url,
          }, tx);
        const edge = await tx.run(
          `INSERT INTO parent_edge (child_id, parent_id, parent_role, source)
           VALUES (@childId, @personId, @role, @source) ON CONFLICT (child_id, parent_id) DO NOTHING`,
          { childId, personId, role: parent.role, source },
        );
        if (!edge.rowCount) {
          results.push({ ...parent, status: 'skipped' });
          continue;
        }
        await identities.registerExternalId(personId, source, parent.externalId, { url: parent.url }, tx);
        results.push({ ...parent, status: 'created', personId });
        addedParentIds.push(personId);
      }
      if (addedParentIds.length === 0) return results;

      const inserted = await tx.queryAll<{ db_id: string }>(
        `INSERT INTO database_membership (db_id, person_id, generation)
         SELECT child.db_id, parent.id, child.generation + 1
         FROM database_membership AS child
         CROSS JOIN unnest(@parentIds::text[]) AS parent(id)
         WHERE child.person_id = @childId
         ORDER BY child.db_id, parent.id
         ON CONFLICT (db_id, person_id) DO NOTHING
         RETURNING db_id`,
        { childId, parentIds: addedParentIds },
      );
      if (inserted.length > 0) await tx.run(
        `UPDATE database_info AS info
         SET person_count = (SELECT COUNT(*) FROM database_membership WHERE db_id = info.db_id)
         WHERE info.db_id = ANY(@treeIds::text[])`,
        { treeIds: inserted.map(row => row.db_id) },
      );
      return results;
    });
  return { linkProviderParents };
}

export const relationshipService = createRelationshipService();
