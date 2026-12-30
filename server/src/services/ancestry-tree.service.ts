import type {
  AncestryPersonCard,
  AncestryFamilyUnit,
  AncestryTreeResult,
  Database,
  Person
} from '@fsf/shared';
import { databaseService } from './database.service.ts';
import { logger } from '../lib/logger.ts';
import {
  BROWSER_PHOTO_SOURCES,
  findLocalPhoto,
  localPhotoRoute,
  PHOTOS_DIR,
  readPhotoIndex,
  type PhotoExists,
} from '../utils/paths.ts';

const TREE_PHOTO_SOURCES = ['ancestry', 'wikitree', 'wiki', 'generic'] as const;
const LEGACY_PHOTO_SOURCES = BROWSER_PHOTO_SOURCES.filter(
  source => !(TREE_PHOTO_SOURCES as readonly string[]).includes(source),
);

/**
 * Resolve the best photo URL for a person
 * Priority: 1. Ancestry photo, 2. WikiTree photo, 3. Wikipedia photo, 4. Scraped FamilySearch photo
 */
export function resolvePhotoUrl(
  personId: string,
  photosDir = PHOTOS_DIR,
  exists?: PhotoExists,
): string | undefined {
  const photo = findLocalPhoto(personId, TREE_PHOTO_SOURCES, photosDir, exists);
  if (photo) return localPhotoRoute(personId, photo.source);

  // Legacy provider-suffixed files outside the display priority are served by the generic route.
  return findLocalPhoto(personId, LEGACY_PHOTO_SOURCES, photosDir, exists)
    ? localPhotoRoute(personId, 'generic')
    : undefined;
}

type ResolvePhoto = (personId: string) => string | undefined;

/** Scan the photo directory once for a request and remember each person's result. */
async function createPhotoResolver(): Promise<ResolvePhoto> {
  const exists = await readPhotoIndex(PHOTOS_DIR);
  const urls = new Map<string, string | undefined>();
  return personId => {
    if (!urls.has(personId)) urls.set(personId, resolvePhotoUrl(personId, PHOTOS_DIR, exists));
    return urls.get(personId);
  };
}

/** Whether a person has a known parent who would not repeat someone on this lineage. */
function hasNewAncestors(id: string, person: Person, db: Database, descendants: ReadonlySet<string>): boolean {
  return !descendants.has(id) && (person.parents || []).some(
    parentId => parentId && db[parentId] && parentId !== id && !descendants.has(parentId),
  );
}

/**
 * Build an AncestryPersonCard from a database person
 */
function buildPersonCard(
  id: string,
  person: Person | undefined,
  db: Database,
  resolvePhoto: ResolvePhoto,
  descendants: ReadonlySet<string> = new Set()
): AncestryPersonCard {
  if (!person) {
    return {
      id,
      name: 'Unknown',
      lifespan: '',
      gender: 'unknown',
      hasMoreAncestors: false
    };
  }

  return {
    id,
    name: person.name,
    lifespan: person.lifespan,
    gender: person.gender || 'unknown',
    photoUrl: resolvePhoto(id),
    hasMoreAncestors: hasNewAncestors(id, person, db, descendants),
    // Extended fields
    birthPlace: person.birth?.place,
    deathPlace: person.death?.place,
    occupation: person.occupation || person.occupations?.[0]
  };
}

/**
 * Build a family unit from two parent IDs.
 * `descendants` holds the lineage from the starting person down to these parents' child. A parent
 * already on it closes a cycle and is shown without its own ancestors. Each branch gets its own
 * copy, so an ancestor shared between branches still renders on both.
 */
function buildFamilyUnit(
  fatherId: string | null | undefined,
  motherId: string | null | undefined,
  db: Database,
  generation: number,
  maxDepth: number,
  resolvePhoto: ResolvePhoto,
  descendants: ReadonlySet<string>
): AncestryFamilyUnit | undefined {
  const father = fatherId ? db[fatherId] : undefined;
  const mother = motherId ? db[motherId] : undefined;

  // If neither parent exists in DB, no family unit
  if (!father && !mother) {
    return undefined;
  }

  // Create unique ID for this family unit
  const unitId = `${fatherId || 'unknown'}_${motherId || 'unknown'}`;

  const unit: AncestryFamilyUnit = {
    id: unitId,
    generation,
    father: fatherId && father ? buildPersonCard(fatherId, father, db, resolvePhoto, descendants) : undefined,
    mother: motherId && mother ? buildPersonCard(motherId, mother, db, resolvePhoto, descendants) : undefined
  };

  // If we haven't reached max depth, recursively build parent units
  if (generation < maxDepth) {
    const buildParentUnit = (id: string | null | undefined, person: Person | undefined) => {
      if (!id || !person?.parents?.length || descendants.has(id)) return undefined;
      const [parentFatherId, parentMotherId] = person.parents;
      return buildFamilyUnit(
        parentFatherId,
        parentMotherId,
        db,
        generation + 1,
        maxDepth,
        resolvePhoto,
        new Set(descendants).add(id)
      );
    };

    // Father's parents - stored separately
    const fathersParentUnit = buildParentUnit(fatherId, father);
    if (fathersParentUnit) {
      unit.fatherParentUnits = [fathersParentUnit];
      // Mark father as NOT having more ancestors since we just loaded them
      if (unit.father) {
        unit.father.hasMoreAncestors = false;
      }
    }

    // Mother's parents - stored separately
    const mothersParentUnit = buildParentUnit(motherId, mother);
    if (mothersParentUnit) {
      unit.motherParentUnits = [mothersParentUnit];
      // Mark mother as NOT having more ancestors since we just loaded them
      if (unit.mother) {
        unit.mother.hasMoreAncestors = false;
      }
    }
  }

  return unit;
}

export const ancestryTreeService = {
  /**
   * Get ancestry tree starting from a person
   * @param dbId Database ID
   * @param personId Starting person ID
   * @param depth Number of generations to load (default 4)
   */
  async getAncestryTree(
    dbId: string,
    personId: string,
    depth = 4
  ): Promise<AncestryTreeResult | null> {
    // The query store returns canonical keys even when the route uses a provider ID.
    const resolved = await databaseService.getPerson(dbId, personId);
    if (!resolved) return null;
    personId = resolved.id;
    // Use optimized limited query instead of loading entire database
    const db = await databaseService.getAncestorsLimited(dbId, personId, depth + 1);
    const rootPerson = db[personId];

    if (!rootPerson) {
      return null;
    }

    const resolvePhoto = await createPhotoResolver();
    const result: AncestryTreeResult = {
      rootPerson: buildPersonCard(personId, rootPerson, db, resolvePhoto),
      maxGenerationLoaded: 0
    };

    // Build parent units
    if (rootPerson.parents && rootPerson.parents.length > 0) {
      const [fatherId, motherId] = rootPerson.parents;
      const parentUnits: AncestryFamilyUnit[] = [];

      const rootParentUnit = buildFamilyUnit(fatherId, motherId, db, 1, depth, resolvePhoto, new Set([personId]));
      if (rootParentUnit) {
        parentUnits.push(rootParentUnit);
        result.parentUnits = parentUnits;
      }
    }

    // Calculate max generation loaded
    const calculateMaxGen = (units: AncestryFamilyUnit[] | undefined, currentGen: number): number => {
      if (!units || units.length === 0) return currentGen - 1;
      let maxGen = currentGen;
      for (const unit of units) {
        if (unit.fatherParentUnits) {
          const childMax = calculateMaxGen(unit.fatherParentUnits, currentGen + 1);
          if (childMax > maxGen) maxGen = childMax;
        }
        if (unit.motherParentUnits) {
          const childMax = calculateMaxGen(unit.motherParentUnits, currentGen + 1);
          if (childMax > maxGen) maxGen = childMax;
        }
      }
      return maxGen;
    };

    result.maxGenerationLoaded = calculateMaxGen(result.parentUnits, 1);

    return result;
  },

  /**
   * Expand ancestry for a specific person (load their parents)
   * Used for lazy loading when user clicks expand button on a person card
   * @param fatherId The person ID to expand (despite the name, this is the person to expand from)
   * @param motherId Alternative person ID to expand (used for mother's lineage)
   */
  async expandAncestry(
    dbId: string,
    fatherId?: string,
    motherId?: string,
    depth = 2
  ): Promise<AncestryFamilyUnit | null> {
    // Use optimized limited query - fetch from the person we're expanding
    const requestedId = fatherId || motherId;
    if (!requestedId) return null;
    const resolved = await databaseService.getPerson(dbId, requestedId);
    if (!resolved) return null;
    const personId = resolved.id;
    const db = await databaseService.getAncestorsLimited(dbId, personId, depth + 1);

    const person = db[personId];
    if (!person) {
      logger.warn('ancestry-tree', `Expand: ${personId} not found in db`);
      return null;
    }
    if (!person.parents || person.parents.length === 0) {
      logger.warn('ancestry-tree', `Expand: ${personId} has no parents defined`);
      return null;
    }

    // Build a family unit from this person's parents
    const [personsFatherId, personsMotherId] = person.parents;
    const father = personsFatherId ? db[personsFatherId] : undefined;
    const mother = personsMotherId ? db[personsMotherId] : undefined;
    logger.data('ancestry-tree', `Expand: ${personId}: father=${personsFatherId || 'none'}, mother=${personsMotherId || 'none'}`);

    const resolvePhoto = await createPhotoResolver();
    const unit = buildFamilyUnit(
      personsFatherId, personsMotherId, db, 1, depth, resolvePhoto, new Set([personId])
    );
    return unit || null;
  }
};
