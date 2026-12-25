import type { AuditStore } from '../services/audit-persistence.js';

export function getAuditDuplicateCandidates(
  store: AuditStore, dbId: string, personId: string, birthYear: number,
): Promise<{ person_id: string; display_name: string; birth_year: number }[]> {
  // Traverse exactly two edges of the same relationship kind. The endpoint
  // indexes cover each lookup, and UNION collapses multiple shared relatives.
  return store.queryAll(
    `WITH spouses AS (
       SELECT person2_id AS spouse_id FROM spouse_edge WHERE person1_id = @personId
       UNION
       SELECT person1_id FROM spouse_edge WHERE person2_id = @personId
     ), candidates AS (
       SELECT other.child_id AS person_id
       FROM parent_edge own JOIN parent_edge other ON other.parent_id = own.parent_id
       WHERE own.child_id = @personId
       UNION
       SELECT other.parent_id
       FROM parent_edge own JOIN parent_edge other ON other.child_id = own.child_id
       WHERE own.parent_id = @personId
       UNION
       SELECT edge.person2_id
       FROM spouses JOIN spouse_edge edge ON edge.person1_id = spouses.spouse_id
       UNION
       SELECT edge.person1_id
       FROM spouses JOIN spouse_edge edge ON edge.person2_id = spouses.spouse_id
     )
     SELECT p.person_id, p.display_name, birth.date_year AS birth_year
     FROM candidates
     JOIN database_membership member ON member.person_id = candidates.person_id AND member.db_id = @dbId
     JOIN person p ON p.person_id = member.person_id
     JOIN LATERAL (
       SELECT date_year FROM vital_event
       WHERE person_id = p.person_id AND event_type = 'birth' AND date_year IS NOT NULL
       ORDER BY id LIMIT 1
     ) birth ON birth.date_year BETWEEN @birthYear - 1 AND @birthYear + 1
     WHERE candidates.person_id <> @personId
       AND EXISTS (SELECT 1 FROM database_membership WHERE db_id = @dbId AND person_id = @personId)
     ORDER BY p.person_id`,
    { dbId, personId, birthYear },
  );
}
