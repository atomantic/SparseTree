import type { PersonWithId, TreeNode, SearchResult } from '@fsf/shared';
import { databaseService } from './database.service.ts';

export const personService = {
  async listPersons(dbId: string, page: number, limit: number): Promise<SearchResult> {
    // Use the database service which handles PostgreSQL with canonical IDs
    const { persons, total } = await databaseService.listPersons(dbId, { page, limit });
    const totalPages = Math.ceil(total / limit);

    return { results: persons, total, page, limit, totalPages };
  },

  async getPerson(dbId: string, personId: string): Promise<PersonWithId | null> {
    // Use the database service which handles PostgreSQL with canonical IDs
    return databaseService.getPerson(dbId, personId);
  },

  async getPersonTree(
    dbId: string,
    personId: string,
    depth: number,
    direction: 'ancestors' | 'descendants'
  ): Promise<TreeNode | null> {
    // getPerson resolves external ids for the root; relatives are then loaded one batch per level.
    const root = await databaseService.getPerson(dbId, personId);
    if (!root) return null;

    const relativeIds = (person: PersonWithId) =>
      (direction === 'ancestors' ? person.parents : person.children) ?? [];

    const loaded = new Map<string, PersonWithId>([[root.id, root]]);
    const requested = new Set([root.id]);
    let frontier = [root];
    for (let level = 0; level < depth && frontier.length > 0; level++) {
      const ids = [...new Set(frontier.flatMap(relativeIds))]
        .filter((id): id is string => Boolean(id) && !requested.has(id!));
      ids.forEach(id => requested.add(id));
      frontier = ids.length ? await databaseService.getPersonsBatch(ids, dbId) : [];
      frontier.forEach(person => loaded.set(person.id, person));
    }

    // Different ids can name one person, so cycles are detected by canonical id.
    const canonicalId = (id: string) => loaded.get(id)?.canonicalId ?? id;

    // `path` holds the current branch only, so a shared ancestor still appears on each branch.
    const buildTree = (p: PersonWithId, currentDepth: number, path: ReadonlySet<string>): TreeNode => {
      const node: TreeNode = {
        id: p.id,
        name: p.name,
        lifespan: p.lifespan,
        location: p.location,
        occupation: p.occupation
      };

      const nextIds = relativeIds(p)
        .filter((id): id is string => Boolean(id) && !path.has(canonicalId(id!)));
      if (nextIds.length === 0) return node;

      if (currentDepth < depth) {
        node.children = nextIds.map(id => {
          const relative = loaded.get(id);
          return relative
            ? buildTree(relative, currentDepth + 1, new Set(path).add(canonicalId(id)))
            : { id, name: 'Unknown', lifespan: '' };
        });
      } else {
        node._collapsed = true;
      }

      return node;
    };

    return buildTree(root, 0, new Set([canonicalId(root.id)]));
  }
};
