import type { BuiltInProvider, ProviderCache } from '@fsf/shared';
import { postgresService, type createPostgresService } from '../db/postgres.service.js';
import { logger } from '../lib/logger.js';
import { json2person } from '../lib/familysearch/index.js';
import { getCachedProviderData } from './providerCache.js';
import { cachedProviderVitalValues, type EventSourceValue } from './auditMismatches.js';

const BUILT_IN_PROVIDERS = new Set<BuiltInProvider>([
  'familysearch', 'ancestry', 'wikitree', '23andme',
]);

function isBuiltInProvider(source: string): source is BuiltInProvider {
  return BUILT_IN_PROVIDERS.has(source as BuiltInProvider);
}

interface CachedProviderAuditData {
  source: BuiltInProvider;
  name: string | null;
  hasParent: boolean;
  vitals: EventSourceValue[];
}

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

export function providerCacheAuditData(source: BuiltInProvider, cache: unknown): CachedProviderAuditData {
  const record = cache as Partial<ProviderCache>;
  const scraped = record.scrapedData;
  if (scraped) {
    return {
      source,
      name: nonBlank(scraped.name),
      hasParent: [scraped.fatherExternalId, scraped.motherExternalId, scraped.fatherName, scraped.motherName]
        .some(nonBlank),
      vitals: cachedProviderVitalValues({ provider: record.provider ?? source, scrapedData: scraped }),
    };
  }
  const person = source === 'familysearch' ? json2person(cache) : undefined;
  return {
    source,
    // The raw FamilySearch parser synthesizes "unknown" when no name was supplied.
    name: person?.name === 'unknown' ? null : nonBlank(person?.name),
    hasParent: person?.parents.some(nonBlank) ?? false,
    vitals: cachedProviderVitalValues({
      provider: source,
      scrapedData: { birth: person?.birth, death: person?.death },
    }),
  };
}

/** Read each linked provider cache once for the identity and vital checks. */
export async function getCachedProviderAuditData(
  personId: string,
  store: Pick<ReturnType<typeof createPostgresService>, 'queryAll'> = postgresService,
): Promise<CachedProviderAuditData[]> {
  const links = await store.queryAll<{ source: string; external_id: string }>(
    'SELECT source, external_id FROM external_identity WHERE person_id = @personId',
    { personId },
  );

  return links.flatMap(link => {
    if (!isBuiltInProvider(link.source)) return [];
    try {
      const cache = getCachedProviderData(link.source, link.external_id);
      return cache ? [providerCacheAuditData(link.source, cache)] : [];
    } catch (error) {
      logger.warn('auditor', `Ignoring unreadable ${link.source} cache for ${personId}: ${String(error)}`);
      return [];
    }
  });
}

export async function getLocalVitalValues(personId: string, store: Pick<ReturnType<typeof createPostgresService>, 'queryAll'>): Promise<EventSourceValue[]> {
  const events = await store.queryAll<{
    event_type: string;
    date_year: number | null;
    place: string | null;
    source: string | null;
  }>(
    `SELECT event_type, date_year, place, source FROM vital_event
     WHERE person_id = @personId
     ORDER BY event_type, source`,
    { personId }
  );

  return events.flatMap(event => {
    const eventValues: EventSourceValue[] = [];
    if (event.date_year !== null) {
      eventValues.push({ eventType: event.event_type, value: event.date_year, source: event.source });
    }
    const place = event.place?.trim();
    if (place) eventValues.push({ eventType: event.event_type, value: place, source: event.source });
    return eventValues;
  });
}
