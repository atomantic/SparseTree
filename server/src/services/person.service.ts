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

    // `path` holds the current branch only, so a shared ancestor still appears on each branch.
    const buildTree = (p: PersonWithId, currentDepth: number, path: ReadonlySet<string>): TreeNode => {
      const node: TreeNode = {
        id: p.id,
        name: p.name,
        lifespan: p.lifespan,
        location: p.location,
        occupation: p.occupation
      };

      const nextIds = relativeIds(p).filter((id): id is string => Boolean(id));
      if (nextIds.length === 0) return node;

      // A person already on this branch closes a cycle: show them once more, without expanding again.
      // Different ids can name one person, so compare canonical ids.
      const key = p.canonicalId ?? p.id;
      if (currentDepth === depth || path.has(key)) {
        node._collapsed = true;
        return node;
      }

      const branch = new Set(path).add(key);
      node.children = nextIds.map(id => {
        const relative = loaded.get(id);
        return relative ? buildTree(relative, currentDepth + 1, branch) : { id, name: 'Unknown', lifespan: '' };
      });
      return node;
    };

    return buildTree(root, 0, new Set());
  }
};
