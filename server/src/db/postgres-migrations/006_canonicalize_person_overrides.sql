-- Preserve the winning row, including its edit timestamp and provenance.
ALTER TABLE local_override DISABLE TRIGGER trg_local_override_updated_at;

WITH legacy_names AS (
    SELECT override.override_id, override.entity_type, override.entity_id, override.updated_at,
           CASE WHEN override.entity_type = 'person' THEN 'display_name'
                ELSE event.event_type || '_' || override.field_name END AS canonical_field
    FROM local_override override
    LEFT JOIN vital_event event
        ON override.entity_type = 'vital_event' AND override.entity_id = event.id::text
    WHERE (override.entity_type = 'person' AND override.field_name = 'name')
       OR (event.id IS NOT NULL AND override.field_name IN ('date', 'place'))
)
DELETE FROM local_override loser
USING legacy_names legacy
JOIN local_override canonical
    ON canonical.entity_type = legacy.entity_type
    AND canonical.entity_id = legacy.entity_id
    AND canonical.field_name = legacy.canonical_field
-- Break timestamp ties the same way as the person read path.
WHERE loser.override_id = CASE
    WHEN (legacy.updated_at, legacy.override_id) > (canonical.updated_at, canonical.override_id)
        THEN canonical.override_id
    ELSE legacy.override_id
END;

UPDATE local_override
SET field_name = 'display_name'
WHERE entity_type = 'person' AND field_name = 'name';

UPDATE local_override override
SET field_name = event.event_type || '_' || override.field_name
FROM vital_event event
WHERE override.entity_type = 'vital_event'
  AND override.entity_id = event.id::text
  AND override.field_name IN ('date', 'place');

ALTER TABLE local_override ENABLE TRIGGER trg_local_override_updated_at;
