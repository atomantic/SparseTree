-- Backfill WikiTree identities from links saved before external identity registration.
INSERT INTO external_identity (person_id, source, external_id, url, last_seen_at)
SELECT augmentation.person_id, 'wikitree', platform->>'externalId', platform->>'url', CURRENT_TIMESTAMP
FROM person_augmentation AS augmentation
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(augmentation.data->'platforms') = 'array'
    THEN augmentation.data->'platforms' ELSE '[]'::jsonb END
) AS platform
WHERE platform->>'platform' = 'wikitree'
  AND NULLIF(platform->>'externalId', '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM external_identity AS identity
    WHERE identity.source = 'wikitree' AND identity.external_id = platform->>'externalId'
  )
ON CONFLICT (source, external_id) DO NOTHING;
