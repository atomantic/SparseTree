/**
 * Map Utilities
 *
 * Lineage colors and geometry for the migration map.
 */

import type { MapPerson, MapCoords } from '@fsf/shared';
import { PATERNAL_COLORS, MATERNAL_COLORS } from '../ancestry-tree/utils/lineageColors';
import { boundsAround, boundsOf, type Bounds } from '../../lib/mercator';

// Self color (for root person)
const SELF_COLOR = '#A37FDB'; // Purple

/**
 * Get the lineage color for a person
 */
export function getPersonColor(person: MapPerson): string {
  if (person.lineage === 'self') return SELF_COLOR;
  const colors = person.lineage === 'paternal' ? PATERNAL_COLORS : MATERNAL_COLORS;
  const index = Math.min(person.generation - 1, colors.length - 1);
  return colors[Math.max(0, index)];
}

/**
 * Build migration lines connecting ancestor birth locations to descendant birth locations.
 * Direction is normalized using generation numbers: always draws from higher gen (ancestor)
 * to lower gen (descendant), regardless of how parentId was assigned.
 */
export function buildMigrationLines(persons: MapPerson[]): Array<{
  from: MapCoords;
  to: MapCoords;
  color: string;
}> {
  const lines: Array<{ from: MapCoords; to: MapCoords; color: string }> = [];
  const personMap = new Map(persons.map(p => [p.id, p]));

  for (const person of persons) {
    if (!person.parentId || !person.birthCoords) continue;
    const connected = personMap.get(person.parentId);
    if (!connected?.birthCoords) continue;

    // Don't draw line if both born in same location
    if (connected.birthCoords.lat === person.birthCoords.lat && connected.birthCoords.lng === person.birthCoords.lng) continue;

    // Always draw from ancestor (higher generation) → descendant (lower generation)
    const [ancestor, descendant] = person.generation > connected.generation
      ? [person, connected]
      : [connected, person];

    lines.push({
      from: ancestor.birthCoords!,
      to: descendant.birthCoords!,
      color: person.lineage === 'paternal' ? PATERNAL_COLORS[0]
        : person.lineage === 'maternal' ? MATERNAL_COLORS[0]
        : SELF_COLOR,
    });
  }

  return lines;
}

/**
 * Calculate bounds that encompass all person markers
 */
export function calculateBounds(persons: MapPerson[]): Bounds | null {
  const points: MapCoords[] = [];

  for (const person of persons) {
    if (person.birthCoords) points.push(person.birthCoords);
    if (person.deathCoords) points.push(person.deathCoords);
  }

  return points.length === 1 ? boundsAround(points[0], 500_000) : boundsOf(points);
}
