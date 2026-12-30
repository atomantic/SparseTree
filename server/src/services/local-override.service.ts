/**
 * Local Override Service
 *
 * Manages user edits that take precedence over provider data.
 * Implements Layer 3 of the three-layer data model:
 * 1. Raw provider data (JSON cache)
 * 2. Provider data in PostgreSQL (person, vital_event, claim)
 * 3. Local overrides (this service) - highest priority
 */

import { ulid } from '../utils/ulid.ts';
import { postgresService, type createPostgresService } from '../db/postgres.service.ts';

export interface LocalOverride {
  overrideId: string;
  entityType: string;
  entityId: string;
  fieldName: string;
  originalValue: string | null;
  overrideValue: string | null;
  reason?: string;
  source?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SetOverrideOptions {
  reason?: string;
  source?: string;
}

type OverrideRow = {
  override_id: string;
  entity_type: string;
  entity_id: string;
  field_name: string;
  original_value: string | null;
  override_value: string | null;
  reason: string | null;
  source: string | null;
  created_at: string | Date;
  updated_at: string | Date;
};

function rowToOverride(row: OverrideRow): LocalOverride {
  return {
    overrideId: row.override_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    fieldName: row.field_name,
    originalValue: row.original_value,
    overrideValue: row.override_value,
    reason: row.reason ?? undefined,
    source: row.source ?? undefined,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function createLocalOverrideService(store: ReturnType<typeof createPostgresService> = postgresService) {
  return {
    /**
     * Set or update an override for a specific field
     */
    async setOverride(
      entityType: string,
      entityId: string,
      fieldName: string,
      value: string | null,
      originalValue: string | null,
      options?: SetOverrideOptions
    ): Promise<LocalOverride> {
      const overrideId = ulid();
      const now = new Date().toISOString();

      return store.transaction(async tx => {
        await tx.run('SELECT pg_advisory_xact_lock(hashtext(@key))', { key: 'sparsetree:json-rebuild' });
        const row = await tx.queryOne<OverrideRow>(
          `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, original_value, override_value, reason, source, created_at, updated_at)
           VALUES (@overrideId, @entityType, @entityId, @fieldName, @originalValue, @overrideValue, @reason, @source, @createdAt, @updatedAt)
           ON CONFLICT(entity_type, entity_id, field_name) DO UPDATE SET
             override_value = @overrideValue,
             reason = COALESCE(@reason, local_override.reason),
             source = COALESCE(@source, local_override.source),
             updated_at = @updatedAt
           RETURNING *`,
          {
            overrideId,
            entityType,
            entityId,
            fieldName,
            originalValue,
            overrideValue: value,
            reason: options?.reason ?? null,
            source: options?.source ?? 'local',
            createdAt: now,
            updatedAt: now,
          }
        );

        if (!row) {
          throw new Error('Failed to set override');
        }
        return rowToOverride(row);
      });
    },

    /**
     * Get the stored value of a person field, ignoring overrides.
     * Event rows are chosen the same way as the vital_event_effective view.
     */
    async getStoredValue(personId: string, fieldName: string): Promise<string | null> {
      if (fieldName === 'display_name' || fieldName === 'gender') {
        const row = await store.queryOne<{ display_name: string; gender: string | null }>(
          'SELECT display_name, gender FROM person WHERE person_id = @personId',
          { personId }
        );
        return row?.[fieldName] ?? null;
      }

      const [eventType, part] = fieldName.split('_');
      const column = part === 'date' ? 'date_original' : 'place';
      const hasValue = part === 'date'
        ? `NULLIF(trim(date_original), '') IS NOT NULL OR date_year IS NOT NULL OR NULLIF(trim(date_formal), '') IS NOT NULL`
        : `NULLIF(trim(place), '') IS NOT NULL`;
      const row = await store.queryOne<{ value: string | null }>(
        `SELECT ${column} AS value FROM vital_event
         WHERE person_id = @personId AND event_type = @eventType AND (${hasValue})
         ORDER BY confidence DESC NULLS LAST, id LIMIT 1`,
        { personId, eventType }
      );
      return row?.value ?? null;
    },

    /**
     * Get a specific override
     */
    async getOverride(entityType: string, entityId: string, fieldName: string): Promise<LocalOverride | null> {
      const row = await store.queryOne<OverrideRow>(
        `SELECT * FROM local_override WHERE entity_type = @entityType AND entity_id = @entityId AND field_name = @fieldName`,
        { entityType, entityId, fieldName }
      );
      return row ? rowToOverride(row) : null;
    },

    /**
     * Get all overrides for a specific entity
     */
    async getOverridesForEntity(entityType: string, entityId: string): Promise<LocalOverride[]> {
      const rows = await store.queryAll<OverrideRow>(
        `SELECT * FROM local_override WHERE entity_type = @entityType AND entity_id = @entityId`,
        { entityType, entityId }
      );
      return rows.map(rowToOverride);
    },

    /**
     * Get all overrides for a person, including related vital events and claims
     */
    async getAllOverridesForPerson(personId: string): Promise<{
      personOverrides: LocalOverride[];
      eventOverrides: LocalOverride[];
      claimOverrides: LocalOverride[];
    }> {
      // Get direct person overrides
      const personOverrides = await this.getOverridesForEntity('person', personId);

      // Get claim IDs for this person
      const claimRows = await store.queryAll<{ claim_id: string }>(
        `SELECT claim_id FROM claim WHERE person_id = @personId`,
        { personId }
      );
      const claimIds = claimRows.map(r => r.claim_id);

      // Get overrides for events, newest first like the vital_event_effective view
      const eventRows = await store.queryAll<OverrideRow>(
        `SELECT o.* FROM local_override o
         JOIN vital_event v ON o.entity_type = 'vital_event' AND o.entity_id = v.id::text
         WHERE v.person_id = @personId
         ORDER BY o.updated_at DESC, o.override_id DESC`,
        { personId }
      );
      const eventOverrides = eventRows.map(rowToOverride);

      // Get overrides for claims
      const claimOverrides: LocalOverride[] = [];
      for (const claimId of claimIds) {
        const overrides = await this.getOverridesForEntity('claim', claimId);
        claimOverrides.push(...overrides);
      }

      return { personOverrides, eventOverrides, claimOverrides };
    },

    /**
     * Remove an override (revert to original value)
     */
    async removeOverride(entityType: string, entityId: string, fieldName: string): Promise<boolean> {
      const result = await store.run(
        `DELETE FROM local_override WHERE entity_type = @entityType AND entity_id = @entityId AND field_name = @fieldName`,
        { entityType, entityId, fieldName }
      );
      return (result.rowCount ?? 0) > 0;
    },

    /**
     * Remove a vital event field's override from every source row for that event.
     * Imports can still add the short legacy spelling (`date` for `birth_date`),
     * which vital_event_effective treats as the same field.
     */
    async removeVitalEventOverrides(personId: string, eventType: string, fieldName: string): Promise<boolean> {
      const result = await store.run(
        `DELETE FROM local_override
         WHERE entity_type = 'vital_event'
           AND entity_id IN (SELECT id::text FROM vital_event WHERE person_id = @personId AND event_type = @eventType)
           AND field_name IN (@fieldName, @legacyFieldName)`,
        { personId, eventType, fieldName, legacyFieldName: fieldName.replace(`${eventType}_`, '') }
      );
      return (result.rowCount ?? 0) > 0;
    },

    /**
     * Check if a field has an override
     */
    async hasOverride(entityType: string, entityId: string, fieldName: string): Promise<boolean> {
      const row = await store.queryOne<{ override_id: string }>(
        `SELECT override_id FROM local_override WHERE entity_type = @entityType AND entity_id = @entityId AND field_name = @fieldName`,
        { entityType, entityId, fieldName }
      );
      return !!row;
    },

    /**
     * Get the effective value for a field (override if exists, otherwise original)
     */
    async getEffectiveValue(
      entityType: string,
      entityId: string,
      fieldName: string,
      originalValue: string | null
    ): Promise<{ value: string | null; isOverridden: boolean; override?: LocalOverride }> {
      const override = await this.getOverride(entityType, entityId, fieldName);
      if (override) {
        return {
          value: override.overrideValue,
          isOverridden: true,
          override,
        };
      }
      return { value: originalValue, isOverridden: false };
    },

    /**
     * Get all overrides (for admin/debug purposes)
     */
    async getAllOverrides(limit = 100, offset = 0): Promise<LocalOverride[]> {
      const rows = await store.queryAll<OverrideRow>(
        `SELECT * FROM local_override ORDER BY updated_at DESC LIMIT @limit OFFSET @offset`,
        { limit, offset }
      );
      return rows.map(rowToOverride);
    },

    /**
     * Count total overrides
     */
    async countOverrides(): Promise<number> {
      const result = await store.queryOne<{ count: number }>('SELECT COUNT(*)::int as count FROM local_override');
      return result?.count ?? 0;
    },

    /**
     * Get vital event ID by person and event type. An event can have one row per
     * source: prefer the row holding the newest override of fieldName, then the
     * row vital_event_effective ranks first.
     */
    async getVitalEventId(personId: string, eventType: string, fieldName?: string): Promise<number | null> {
      const row = await store.queryOne<{ id: number }>(
        `SELECT v.id FROM vital_event v
         LEFT JOIN local_override o
           ON o.entity_type = 'vital_event' AND o.entity_id = v.id::text AND o.field_name = @fieldName
         WHERE v.person_id = @personId AND v.event_type = @eventType
         ORDER BY o.updated_at DESC NULLS LAST, o.override_id DESC, v.confidence DESC NULLS LAST, v.id
         LIMIT 1`,
        { personId, eventType, fieldName: fieldName ?? null }
      );
      return row ? Number(row.id) : null;
    },

    /**
     * Create a vital event if it doesn't exist (for adding overrides to events that don't have source data)
     */
    async ensureVitalEvent(personId: string, eventType: string, fieldName?: string): Promise<number> {
      const existingId = await this.getVitalEventId(personId, eventType, fieldName);
      if (existingId !== null) {
        return existingId;
      }

      // Create a new vital event with local source
      const row = await store.queryOne<{ id: string }>(
        `INSERT INTO vital_event (person_id, event_type, source)
         VALUES (@personId, @eventType, 'local')
         ON CONFLICT (person_id, event_type, source) DO UPDATE SET source = EXCLUDED.source
         RETURNING id`,
        { personId, eventType }
      );

      if (!row) throw new Error('Failed to create vital event');
      return Number(row.id);
    },

    /**
     * Add a new claim (occupation, alias, etc.)
     */
    async addClaim(personId: string, predicate: string, value: string): Promise<{ claimId: string }> {
      const claimId = ulid();

      await store.run(
        `INSERT INTO claim (claim_id, person_id, predicate, value_text, source) VALUES (@claimId, @personId, @predicate, @value, 'local')`,
        { claimId, personId, predicate, value }
      );

      return { claimId };
    },

    /**
     * Update a claim value
     */
    async updateClaim(claimId: string, value: string): Promise<boolean> {
      const result = await store.run(
        `UPDATE claim SET value_text = @value WHERE claim_id = @claimId`,
        { claimId, value }
      );
      return (result.rowCount ?? 0) > 0;
    },

    /**
     * Delete a claim
     */
    async deleteClaim(claimId: string): Promise<boolean> {
      return store.transaction(async tx => {
        await tx.run(
          `DELETE FROM local_override WHERE entity_type = 'claim' AND entity_id = @claimId`,
          { claimId }
        );
        const result = await tx.run('DELETE FROM claim WHERE claim_id = @claimId', { claimId });
        return (result.rowCount ?? 0) > 0;
      });
    },

    /**
     * Get a claim by ID
     */
    async getClaim(claimId: string): Promise<{ claimId: string; personId: string; predicate: string; value: string; source: string } | null> {
      const row = await store.queryOne<{
        claim_id: string;
        person_id: string;
        predicate: string;
        value_text: string;
        source: string;
      }>(`SELECT claim_id, person_id, predicate, value_text, source FROM claim WHERE claim_id = @claimId`, { claimId });

      if (!row) return null;
      return {
        claimId: row.claim_id,
        personId: row.person_id,
        predicate: row.predicate,
        value: row.value_text,
        source: row.source,
      };
    },

    /**
     * Get all claims for a person (with override data merged)
     */
    async getClaimsForPerson(personId: string, predicate?: string): Promise<Array<{
      claimId: string;
      predicate: string;
      value: string | null;
      source: string;
      isOverridden: boolean;
      originalValue?: string;
    }>> {
      let query = `SELECT claim_id, predicate, value_text, source FROM claim WHERE person_id = @personId`;
      const params: Record<string, unknown> = { personId };

      if (predicate) {
        query += ` AND predicate = @predicate`;
        params.predicate = predicate;
      }

      const rows = await store.queryAll<{
        claim_id: string;
        predicate: string;
        value_text: string;
        source: string;
      }>(query, params);

      return Promise.all(rows.map(async row => {
        const override = await this.getOverride('claim', row.claim_id, 'value_text');
        return {
          claimId: row.claim_id,
          predicate: row.predicate,
          value: override ? override.overrideValue : row.value_text,
          source: row.source,
          isOverridden: !!override,
          originalValue: override ? row.value_text : undefined,
        };
      }));
    },
  };
}

export const localOverrideService = createLocalOverrideService();
