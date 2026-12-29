-- Repair membership for parents linked through provider comparisons or Ancestry profiles.
DO $backfill$
DECLARE
  affected_trees text[] := '{}';
  inserted_trees text[];
BEGIN
  LOOP
    WITH inserted AS (
      INSERT INTO database_membership (db_id, person_id, generation)
      SELECT child.db_id, edge.parent_id, MIN(child.generation) + 1
      FROM database_membership AS child
      JOIN parent_edge AS edge ON edge.child_id = child.person_id
      WHERE edge.source IN ('ancestry', 'wikitree', '23andme')
        AND NOT EXISTS (
          SELECT 1 FROM database_membership AS existing
          WHERE existing.db_id = child.db_id AND existing.person_id = edge.parent_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM parent_edge AS other
          WHERE other.child_id = edge.child_id AND other.parent_id <> edge.parent_id
            AND other.parent_role IS NOT DISTINCT FROM edge.parent_role
        )
      GROUP BY child.db_id, edge.parent_id
      ORDER BY child.db_id, edge.parent_id
      ON CONFLICT (db_id, person_id) DO NOTHING
      RETURNING db_id
    )
    SELECT array_agg(DISTINCT db_id) INTO inserted_trees FROM inserted;

    EXIT WHEN inserted_trees IS NULL;
    affected_trees := affected_trees || inserted_trees;
  END LOOP;

  UPDATE database_info AS info
  SET person_count = (SELECT COUNT(*) FROM database_membership WHERE db_id = info.db_id)
  WHERE info.db_id = ANY(affected_trees);
END
$backfill$;
