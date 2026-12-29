import type { PersonWithId } from '@fsf/shared';
import type { PostgresStore } from './postgres-database.ts';

export async function loadParentSlots(store: PostgresStore, personIds: string[]) {
  const parentEdges = await store.queryAll<{
    child_id: string;
    parent_id: string;
    parent_role: string | null;
  }>(`SELECT child_id, parent_id, parent_role FROM parent_edge WHERE child_id = ANY(@personIds::text[]) ORDER BY child_id, id`, { personIds });

  const parentMap = new Map<string, PersonWithId['parents']>();
  const unplacedEdges: typeof parentEdges = [];
  for (const edge of parentEdges) {
    const parents = parentMap.get(edge.child_id) ?? [];
    parentMap.set(edge.child_id, parents);
    if (edge.parent_role === 'father' && !parents[0]) {
      parents[0] = edge.parent_id;
    } else if (edge.parent_role === 'mother' && !parents[1]) {
      parents[0] ??= null;
      parents[1] = edge.parent_id;
    } else {
      unplacedEdges.push(edge);
    }
  }

  // Fill vacancies after reserving the slots for explicit roles.
  for (const edge of unplacedEdges) {
    const parents = parentMap.get(edge.child_id)!;
    const vacant = parents.indexOf(null);
    parents[vacant === -1 ? parents.length : vacant] = edge.parent_id;
  }

  return parentMap;
}
