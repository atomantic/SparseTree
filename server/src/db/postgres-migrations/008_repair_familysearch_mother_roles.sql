-- Older FamilySearch imports could shift a lone second parent into the father slot.
UPDATE parent_edge AS edge
SET parent_role = 'mother'
FROM person AS parent
WHERE edge.parent_id = parent.person_id
  AND edge.source = 'familysearch'
  AND edge.parent_role = 'father'
  AND parent.gender = 'female'
  AND NOT EXISTS (
    SELECT 1
    FROM parent_edge AS other
    WHERE other.child_id = edge.child_id
      AND other.id <> edge.id
  );
