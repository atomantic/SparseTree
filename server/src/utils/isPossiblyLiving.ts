import type { Person, VitalEvent } from '@fsf/shared';
import { parseYear } from './parseYear.ts';

const LIFETIME_YEARS = 110;

// Some providers put "Living" in the death date of a person who has not died.
const isDeathRecord = (event: VitalEvent | undefined): boolean =>
  Boolean(event) && event?.date?.trim().toLowerCase() !== 'living';

/**
 * Privacy check: flagged living, or born within the last 110 years with no death or burial.
 * The flag alone is not enough because GEDCOM imports always store `living: false`.
 */
export const isPossiblyLiving = (person: Person): boolean => {
  if (person.living) return true;
  if (isDeathRecord(person.death) || isDeathRecord(person.burial)) return false;

  const cutoff = new Date().getFullYear() - LIFETIME_YEARS;
  // Any recent birth year counts: a local date edit can leave `dateFormal` stale.
  return [person.birth?.date, person.birth?.dateFormal, person.lifespan?.split('-')[0]]
    .some(date => (parseYear(date) ?? -Infinity) > cutoff);
};
