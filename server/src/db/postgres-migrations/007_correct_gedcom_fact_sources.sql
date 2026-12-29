-- Older GEDCOM imports wrote facts as FamilySearch. Relabel only people
-- with GEDCOM identities and no FamilySearch identity, keeping row IDs
-- so local overrides stay attached.
WITH gedcom_people AS (
    SELECT person_id
    FROM external_identity AS identity
    WHERE source = 'gedcom'
      AND NOT EXISTS (
          SELECT 1
          FROM external_identity AS familysearch
          WHERE familysearch.person_id = identity.person_id
            AND familysearch.source = 'familysearch'
      )
),
relabel_vital_event AS (
    UPDATE vital_event
    SET source = 'gedcom'
    WHERE source = 'familysearch'
      AND person_id IN (SELECT person_id FROM gedcom_people)
),
relabel_claim AS (
    UPDATE claim
    SET source = 'gedcom'
    WHERE source = 'familysearch'
      AND person_id IN (SELECT person_id FROM gedcom_people)
),
relabel_life_event AS (
    UPDATE life_event
    SET source = 'gedcom'
    WHERE source = 'familysearch'
      AND person_id IN (SELECT person_id FROM gedcom_people)
)
UPDATE note
SET source = 'gedcom'
WHERE source = 'familysearch'
  AND person_id IN (SELECT person_id FROM gedcom_people);
