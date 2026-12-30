-- Touch each affected database once per membership insert statement instead of
-- once per inserted row.
CREATE OR REPLACE FUNCTION sparsetree_touch_database_info_statement()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE database_info
    SET updated_at = CURRENT_TIMESTAMP
    WHERE db_id IN (SELECT DISTINCT db_id FROM inserted);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_database_membership_insert ON database_membership;

CREATE TRIGGER trg_database_membership_insert
AFTER INSERT ON database_membership
REFERENCING NEW TABLE AS inserted
FOR EACH STATEMENT EXECUTE FUNCTION sparsetree_touch_database_info_statement();

-- Only the row-level trigger used this baseline function.
DROP FUNCTION IF EXISTS sparsetree_touch_database_info();
