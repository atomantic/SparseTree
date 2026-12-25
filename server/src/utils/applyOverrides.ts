/** Apply PostgreSQL user edits after assembling provider-owned person rows. */
import { postgresService, type createPostgresService } from '../db/postgres.service.js';

interface OverridablePerson {
  name?: string;
  birthName?: string;
  gender?: string;
  bio?: string;
  birth?: { date?: string; place?: string };
  death?: { date?: string; place?: string };
  burial?: { date?: string; place?: string };
  lifespan?: string;
  location?: string;
}

export interface OverrideField {
  entity_type: string;
  field_name: string;
  override_value: string | null;
  event_type: string | null;
}

interface OverrideRow extends OverrideField {
  person_id: string;
}

type OverrideStore = ReturnType<typeof createPostgresService>;

/** Apply already-loaded override rows. Later rows win; null clears fields that allow it. */
export function applyOverrideFields(person: OverridablePerson, fields: readonly OverrideField[]): void {
  for (const field of fields) {
    const value = field.override_value;
    if (field.entity_type === 'person') {
      if (['name', 'display_name'].includes(field.field_name) && value !== null) person.name = value;
      else if (field.field_name === 'gender' && value !== null) person.gender = value;
      else if (['birth_name', 'birthName'].includes(field.field_name)) person.birthName = value ?? undefined;
      else if (field.field_name === 'bio') person.bio = value ?? undefined;
      continue;
    }
    const eventType = field.event_type;
    if (eventType !== 'birth' && eventType !== 'death' && eventType !== 'burial') continue;
    const event = person[eventType] ??= {};
    if (field.field_name === 'date' || field.field_name === `${eventType}_date`) event.date = value ?? undefined;
    else if (field.field_name === 'place' || field.field_name === `${eventType}_place`) event.place = value ?? undefined;
  }
}

/**
 * One lookup for a whole person list.
 * Person rows use the entity index; event rows start from vital_event.person_id.
 * updated_at, override_id matches the previous single-person order so later edits win.
 */
export async function loadOverridesBatch(
  personIds: readonly string[],
  store: OverrideStore = postgresService,
): Promise<Map<string, OverrideField[]>> {
  const grouped = new Map<string, OverrideField[]>();
  if (personIds.length === 0) return grouped;
  const rows = await store.queryAll<OverrideRow>(
    `SELECT o.entity_id AS person_id, o.entity_type, o.field_name, o.override_value,
            NULL::text AS event_type, o.updated_at, o.override_id
     FROM local_override o
     WHERE o.entity_type = 'person' AND o.entity_id = ANY(@personIds::text[])
     UNION ALL
     SELECT e.person_id, o.entity_type, o.field_name, o.override_value,
            e.event_type, o.updated_at, o.override_id
     FROM vital_event e
     JOIN local_override o ON o.entity_type = 'vital_event' AND o.entity_id = e.id::text
     WHERE e.person_id = ANY(@personIds::text[])
     ORDER BY updated_at, override_id`,
    { personIds: [...personIds] },
  );
  for (const row of rows) {
    const fields = grouped.get(row.person_id) ?? [];
    fields.push({
      entity_type: row.entity_type,
      field_name: row.field_name,
      override_value: row.override_value,
      event_type: row.event_type,
    });
    grouped.set(row.person_id, fields);
  }
  return grouped;
}

export function createOverrideApplier(store: OverrideStore = postgresService) {
  return async function applyLocalOverrides(
    person: OverridablePerson,
    personId: string,
    options?: { recomputeLifespan?: (person: OverridablePerson) => void },
  ): Promise<void> {
    const overrides = await loadOverridesBatch([personId], store);
    applyOverrideFields(person, overrides.get(personId) ?? []);
    options?.recomputeLifespan?.(person);
  };
}

export const applyLocalOverrides = createOverrideApplier();
