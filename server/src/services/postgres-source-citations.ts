import type { SourceCitation } from '@fsf/shared';
import type { PostgresStore } from './postgres-database.ts';

/** Citations of each person and of their vital events, in the order they were stored. */
export async function loadSourceCitations(store: PostgresStore, personIds: string[]) {
  const rows = await store.queryAll<{
    person_id: string;
    fact: SourceCitation['fact'] | null;
    title: string | null;
    author: string | null;
    publisher: string | null;
    repository: string | null;
    page: string | null;
  }>(`SELECT cited.person_id, cited.fact, c.title, c.author, c.publisher, c.repository, c.page
     FROM (
       SELECT 'person' AS entity_type, id AS entity_id, id AS person_id, NULL AS fact
       FROM unnest(@personIds::text[]) AS person(id)
       UNION ALL
       SELECT 'vital_event', id::text, person_id, event_type FROM vital_event
       WHERE person_id = ANY(@personIds::text[]) AND event_type IN ('birth', 'death', 'burial')
     ) AS cited
     JOIN source_citation c USING (entity_type, entity_id)
     ORDER BY c.citation_id`, { personIds });

  const citations = new Map<string, SourceCitation[]>();
  for (const { person_id, ...row } of rows) {
    // A missing column is left out, as it is in the JSON files.
    const citation: SourceCitation = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
    citations.set(person_id, [...(citations.get(person_id) ?? []), citation]);
  }
  return citations;
}
