-- Keep the precedence and boundaries in sync with utils/parseYear.ts.
CREATE FUNCTION sparsetree_year(value TEXT) RETURNS INTEGER
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
    cleaned TEXT := regexp_replace(value, '^\s+|\s+$', '', 'g');
    bc TEXT := substring(cleaned FROM '(\d+)\s*[Bb]\.?[Cc]\.?');
BEGIN
    IF bc IS NOT NULL THEN
        RETURN ('-' || bc)::integer;
    END IF;
    RETURN COALESCE(
        substring(cleaned FROM '^([+-]?\d{3,4})(?=$|-)'),
        substring(cleaned COLLATE "C" FROM '\m(\d{3,4})\M'),
        substring(cleaned FROM '^([+-]?\d{1,4})$')
    )::integer;
EXCEPTION WHEN numeric_value_out_of_range THEN
    RETURN NULL;
END;
$$;

-- Keep the newest spelling of each field, including legacy imports. A null
-- array element clears a nullable field; an absent array means no edit.
CREATE VIEW person_effective AS
SELECT p.person_id, COALESCE(o.display_name[1], p.display_name) AS display_name,
       CASE WHEN o.birth_name IS NULL THEN p.birth_name ELSE o.birth_name[1] END AS birth_name,
       COALESCE(o.gender, p.gender) AS gender, p.living,
       CASE WHEN o.bio IS NULL THEN p.bio ELSE o.bio[1] END AS bio,
       p.is_unusual_death, p.created_at, p.updated_at
FROM person p
LEFT JOIN (
    SELECT entity_id,
        array_agg(override_value ORDER BY updated_at DESC, override_id DESC)
            FILTER (WHERE field_name IN ('display_name', 'name') AND override_value IS NOT NULL) AS display_name,
        array_agg(override_value ORDER BY updated_at DESC, override_id DESC)
            FILTER (WHERE field_name IN ('birth_name', 'birthName')) AS birth_name,
        max(override_value) FILTER (WHERE field_name = 'gender') AS gender,
        array_agg(override_value) FILTER (WHERE field_name = 'bio') AS bio
    FROM local_override WHERE entity_type = 'person'
    GROUP BY entity_id
) o ON o.entity_id = p.person_id;

-- Select the date and place independently across sources. Keep the winning
-- provider's metadata with its value, and discard stale metadata on edits.
CREATE VIEW vital_event_effective AS
SELECT person_id, event_type,
    CASE WHEN dates IS NULL THEN (provider_date).date_original ELSE dates[1] END AS date_original,
    CASE WHEN dates IS NULL THEN (provider_date).date_formal END AS date_formal,
    CASE WHEN dates IS NULL THEN COALESCE((provider_date).date_year, sparsetree_year((provider_date).date_original))
         ELSE sparsetree_year(dates[1]) END AS date_year,
    CASE WHEN places IS NULL THEN (provider_place).place ELSE places[1] END AS place,
    CASE WHEN places IS NULL THEN (provider_place).place_id END AS place_id,
    dates IS NOT NULL AS date_edited, places IS NOT NULL AS place_edited
FROM (
    SELECT v.person_id, v.event_type,
        (array_agg(v ORDER BY v.confidence DESC NULLS LAST, v.id)
            FILTER (WHERE NULLIF(trim(v.date_original), '') IS NOT NULL
                OR v.date_year IS NOT NULL OR NULLIF(trim(v.date_formal), '') IS NOT NULL))[1] AS provider_date,
        (array_agg(v ORDER BY v.confidence DESC NULLS LAST, v.id)
            FILTER (WHERE NULLIF(trim(v.place), '') IS NOT NULL))[1] AS provider_place,
        array_agg(o.override_value ORDER BY o.updated_at DESC, o.override_id DESC)
            FILTER (WHERE o.field_name IN ('date', v.event_type || '_date')) AS dates,
        array_agg(o.override_value ORDER BY o.updated_at DESC, o.override_id DESC)
            FILTER (WHERE o.field_name IN ('place', v.event_type || '_place')) AS places
    FROM vital_event v
    LEFT JOIN local_override o ON o.entity_type = 'vital_event' AND o.entity_id = v.id::text
    GROUP BY v.person_id, v.event_type
) selected;

CREATE VIEW claim_effective AS
SELECT c.claim_id, c.person_id, c.predicate,
       CASE WHEN o.override_id IS NULL THEN c.value_text ELSE o.override_value END AS value_text,
       c.created_at, o.updated_at AS edited_at
FROM claim c
LEFT JOIN local_override o ON o.entity_type = 'claim' AND o.entity_id = c.claim_id AND o.field_name = 'value_text';

CREATE OR REPLACE FUNCTION sparsetree_refresh_person_search(target_id TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    -- Serialize concurrent edits to the same person's search document.
    PERFORM 1 FROM person WHERE person_id = target_id FOR NO KEY UPDATE;
    INSERT INTO person_search (person_id, display_name, birth_name, aliases, bio, occupations)
    SELECT p.person_id, p.display_name, COALESCE(p.birth_name, ''),
        COALESCE((SELECT string_agg(value_text, ' ' ORDER BY claim_id)
            FROM claim_effective WHERE person_id = target_id AND predicate = 'alias'), ''),
        COALESCE(p.bio, ''),
        COALESCE((SELECT string_agg(value_text, ' ' ORDER BY claim_id)
            FROM claim_effective WHERE person_id = target_id AND predicate = 'occupation'), '')
    FROM person_effective p WHERE p.person_id = target_id
    ON CONFLICT (person_id) DO UPDATE SET
        display_name = EXCLUDED.display_name, birth_name = EXCLUDED.birth_name,
        aliases = EXCLUDED.aliases, bio = EXCLUDED.bio, occupations = EXCLUDED.occupations;
END;
$$;

CREATE FUNCTION sparsetree_search_override_changed()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    -- Refresh both owners if an import retargets an edit.
    PERFORM sparsetree_refresh_person_search(person_id)
    FROM (
        SELECT DISTINCT CASE WHEN e.kind = 'person' THEN e.id ELSE c.person_id END AS person_id
        FROM (VALUES (OLD.entity_type, OLD.entity_id), (NEW.entity_type, NEW.entity_id)) e(kind, id)
        LEFT JOIN claim c ON e.kind = 'claim' AND c.claim_id = e.id
        ORDER BY person_id
    ) affected WHERE person_id IS NOT NULL;
    RETURN NULL;
END;
$$;

CREATE TRIGGER search_override_changed
    AFTER INSERT OR UPDATE OR DELETE ON local_override
    FOR EACH ROW EXECUTE FUNCTION sparsetree_search_override_changed();

SELECT sparsetree_refresh_person_search(person_id)
FROM (
    SELECT entity_id AS person_id FROM local_override WHERE entity_type = 'person'
    UNION
    SELECT c.person_id FROM local_override o JOIN claim c ON o.entity_id = c.claim_id
    WHERE o.entity_type = 'claim'
) affected;
