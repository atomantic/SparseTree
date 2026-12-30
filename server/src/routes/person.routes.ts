import { searchService as defaultSearchService } from '../services/search.service.ts';
import { databaseService as defaultDatabaseService } from '../services/database.service.ts';
import { createRouter, type Response } from '../lib/http.ts';
import fs from 'fs';
import { ulid } from '../utils/ulid.ts';
import { relationshipService as defaultRelationshipService } from '../services/relationship.service.ts';
import { personService as defaultPersonService } from '../services/person.service.ts';
import { idMappingService as defaultIdMappingService } from '../services/id-mapping.service.ts';
import { localOverrideService as defaultLocalOverrideService } from '../services/local-override.service.ts';
import { familySearchRefreshService as defaultFamilySearchRefreshService } from '../services/familysearch-refresh.service.ts';
import { augmentationService as defaultAugmentationService } from '../services/augmentation.service.ts';
import { postgresService as defaultPostgresService } from '../db/postgres.service.ts';
import { logger } from '../lib/logger.ts';
import { lockPostgresRebuild } from '../lib/postgres-writer.ts';
import { BUILT_IN_PROVIDERS, type BuiltInProvider, type PersonFamily } from '@fsf/shared';
import { BROWSER_PHOTO_SOURCES, findLocalPhoto, hasLocalPhoto, InvalidPathError, PHOTOS_DIR, removeOtherPhotoExtension, requireFileId, resolveInside } from '../utils/paths.ts';
import { resolveCanonicalOrFail as resolveCanonicalWithService } from '../utils/resolveCanonical.ts';
import { isCanonicalId } from '../utils/validation.ts';
import { getCachedProviderData } from '../utils/providerCache.ts';
import { providerPersonUrl } from '../utils/providerPersonUrl.ts';

const VALID_RELATIONSHIP_TYPES = ['father', 'mother', 'spouse', 'child'] as const;

/** Event type named by an override field such as `birth_date`, or null if it is not editable. */
function overrideEventType(fieldName: string): string | null {
  const eventType = fieldName.split('_')[0];
  return ['birth', 'death', 'burial'].includes(eventType) ? eventType : null;
}

function relationshipPair(personId: string, targetId: string, relationshipType: string) {
  if (relationshipType === 'spouse') {
    const [firstId, secondId] = [personId, targetId].sort();
    return { entityType: 'spouse_edge', firstId, secondId };
  }
  const [firstId, secondId] = relationshipType === 'child' ? [targetId, personId] : [personId, targetId];
  return { entityType: 'parent_edge', firstId, secondId };
}

export interface PersonRouteServices {
  searchService?: typeof defaultSearchService;
  databaseService?: typeof defaultDatabaseService;
  relationshipService?: typeof defaultRelationshipService;
  personService?: typeof defaultPersonService;
  idMappingService?: typeof defaultIdMappingService;
  localOverrideService?: typeof defaultLocalOverrideService;
  familySearchRefreshService?: typeof defaultFamilySearchRefreshService;
  augmentationService?: typeof defaultAugmentationService;
  postgresService?: typeof defaultPostgresService;
}

export const createPersonRoutes = (services: PersonRouteServices = {}) => {
  const {
    searchService = defaultSearchService,
    databaseService = defaultDatabaseService,
    relationshipService = defaultRelationshipService,
    personService = defaultPersonService,
    idMappingService = defaultIdMappingService,
    localOverrideService = defaultLocalOverrideService,
    familySearchRefreshService = defaultFamilySearchRefreshService,
    augmentationService = defaultAugmentationService,
    postgresService = defaultPostgresService,
  } = services;
  const personRoutes = createRouter();
  const resolveCanonicalOrFail = (personId: string, res: Response) =>
    resolveCanonicalWithService(personId, res, idMappingService);

  /**
   * Resolve the entity ID for override operations.
   * For 'person' entities, uses canonical ID. For 'vital_event' without an explicit entityId,
   * finds the event row to edit, or creates one, based on the fieldName prefix.
   */
  async function resolveOverrideEntityId(
    entityType: string,
    entityId: string | undefined,
    fieldName: string,
    canonical: string
  ): Promise<string | null> {
    if (entityType === 'person') return canonical;

    if (entityType === 'vital_event' && !entityId) {
      const eventType = overrideEventType(fieldName);
      return eventType && (await localOverrideService.ensureVitalEvent(canonical, eventType, fieldName)).toString();
    }

    return entityId || null;
  }

  /**
   * Verify a claim exists and belongs to the given person. Sends 404 if not.
   * Returns the claim if valid, null otherwise.
   */
  async function verifyClaimOwnership(claimId: string, canonical: string, res: Response) {
    const existingClaim = await localOverrideService.getClaim(claimId);
    if (!existingClaim || existingClaim.personId !== canonical) {
      res.status(404).json({
        success: false,
        error: 'Claim not found or does not belong to this person'
      });
      return null;
    }
    return existingClaim;
  }

  // GET /api/persons/:dbId - List persons in database
  personRoutes.get('/:dbId', async (req, res) => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 50;
    const result = await personService.listPersons(req.params.dbId, page, limit);
    res.json({ success: true, data: result });
  });

  // GET /api/persons/:dbId/quick-search?q=name
  // Must be registered before /:dbId/:personId to avoid route conflict
  personRoutes.get('/:dbId/quick-search', async (req, res) => {
    const rawQ = req.query.q;
    const q = (Array.isArray(rawQ) ? rawQ[0] : rawQ || '').toString().trim();
    const data = await searchService.quickSearch(req.params.dbId, q);
    res.json({ success: true, data });
  });

  // GET /api/persons/:dbId/:personId/family - Get person, relatives and local photo availability
  personRoutes.get('/:dbId/:personId/family', async (req, res) => {
    const { dbId, personId } = req.params;
    const person = await personService.getPerson(dbId, personId);
    if (!person) return res.status(404).json({ success: false, error: 'Person not found' });

    const ids = [...new Set([...person.parents, ...(person.spouses ?? []), ...person.children]
      .filter((id): id is string => Boolean(id)))];
    const relatives = await databaseService.getPersonsBatch(ids, dbId).catch((error: unknown) => {
      logger.warn('person', `Could not load family members: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    // Photo URLs use the route ID, which can differ from the returned canonical ID.
    const photoExists = (id: string, check: () => boolean) => {
      if (!/^[\w:-]+$/.test(id)) return false;
      try {
        return check();
      } catch (error) {
        if (error instanceof InvalidPathError) return false;
        throw error;
      }
    };
    const hasPersonPhoto = (source: typeof BROWSER_PHOTO_SOURCES[number]) => photoExists(personId, () => hasLocalPhoto(personId, source));
    const familysearch = hasPersonPhoto('familysearch');
    const wiki = hasPersonPhoto('wiki');
    const ancestry = hasPersonPhoto('ancestry');
    const wikitree = hasPersonPhoto('wikitree');
    const linkedin = hasPersonPhoto('linkedin');
    const data: PersonFamily = {
      person,
      relatives: Object.fromEntries((relatives ?? []).map(relative => {
        const hasPhoto = photoExists(relative.id, () => Boolean(findLocalPhoto(relative.id, BROWSER_PHOTO_SOURCES)));
        return [relative.id, { ...relative, hasPhoto }];
      })),
      photos: {
        primary: familysearch || wiki || ancestry || wikitree || linkedin ||
          hasPersonPhoto('generic') || hasPersonPhoto('23andme') || hasPersonPhoto('findagrave'),
        familysearch, wiki, ancestry, wikitree, linkedin,
      },
      ...(relatives === null && { relativesUnavailable: true }),
    };
    res.json({ success: true, data });
  });

  // GET /api/persons/:dbId/:personId - Get single person
  personRoutes.get('/:dbId/:personId', async (req, res) => {
    // Services handle ID resolution internally (accepts both canonical ULID and external IDs)
    const result = await personService.getPerson(req.params.dbId, req.params.personId);
    if (!result) return res.status(404).json({ success: false, error: 'Person not found' });
    res.json({ success: true, data: result });
  });

  // GET /api/persons/:dbId/:personId/tree - Get tree data for D3
  personRoutes.get('/:dbId/:personId/tree', async (req, res) => {
    const requestedDepth = parseInt(req.query.depth as string);
    const depth = Number.isNaN(requestedDepth) ? 5 : Math.min(Math.max(requestedDepth, 1), 15);
    const direction = req.query.direction || 'ancestors';
    if (direction !== 'ancestors' && direction !== 'descendants') {
      return res.status(400).json({ success: false, error: "direction must be 'ancestors' or 'descendants'" });
    }
    const result = await personService.getPersonTree(req.params.dbId, req.params.personId, depth, direction);
    if (result === null) return res.status(404).json({ success: false, error: 'Person not found' });
    res.json({ success: true, data: result });
  });

  // GET /api/persons/:dbId/:personId/identities - Get all external IDs for a person
  personRoutes.get('/:dbId/:personId/identities', async (req, res, next) => {
    // Resolve to canonical ID (services accept both formats)
    const canonical = await idMappingService.resolveId(req.params.personId, 'familysearch') || req.params.personId;

    const externalIds = await idMappingService.getExternalIds(canonical);
    if (externalIds.size === 0) {
      return res.status(404).json({
        success: false,
        error: 'Person not found in canonical database'
      });
    }

    const identities = Array.from(externalIds.entries()).map(([source, externalId]) => ({
      source,
      externalId,
      url: providerPersonUrl(source, externalId),
    }));

    res.json({
      success: true,
      data: {
        canonicalId: canonical,
        identities,
      }
    });
  });

  // POST /api/persons/:dbId/:personId/link - Link external ID to person
  personRoutes.post('/:dbId/:personId/link', async (req, res, next) => {
    const { source, externalId, url, confidence } = req.body;

    if (!source || !externalId) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: source, externalId'
      });
    }

    if (typeof externalId !== 'string' || externalId.includes('..')) {
      throw new InvalidPathError('Invalid external ID');
    }
    requireFileId(externalId);

    const canonical = await resolveCanonicalOrFail(req.params.personId, res);
    if (!canonical) return;

    await idMappingService.registerExternalId(canonical, source, externalId, { url, confidence });

    res.json({
      success: true,
      data: {
        canonicalId: canonical,
        source,
        externalId,
      }
    });
  });

  // POST /api/persons/:dbId/:personId/sync - Sync person data from FamilySearch
  // Uses API-based refresh (no browser navigation) to check for merges/redirects and update ID mappings
  personRoutes.post('/:dbId/:personId/sync', async (req, res, next) => {
    const { dbId, personId } = req.params;

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    // Get the FamilySearch ID for this person
    const fsId = await idMappingService.getExternalId(canonical, 'familysearch');
    if (!fsId) {
      return res.status(400).json({
        success: false,
        error: 'Person has no linked FamilySearch ID'
      });
    }

    // Use API-based refresh service (extracts token from browser cookies, no page navigation)
    const result = await familySearchRefreshService.refreshPerson(dbId, personId).catch(err => ({
      success: false as const,
      error: err.message as string,
    }));

    if (!result.success) {
      // Check for specific auth errors
      const errorMsg = result.error || 'Failed to refresh from FamilySearch';
      if (errorMsg.includes('authentication') || errorMsg.includes('Not authenticated')) {
        return res.status(401).json({
          success: false,
          error: 'Not logged in to FamilySearch. Please log in via the browser.'
        });
      }
      return res.status(500).json({
        success: false,
        error: errorMsg
      });
    }

    // Return result with redirect info
    res.json({
      success: true,
      data: {
        canonicalId: canonical,
        originalFsId: result.originalFsId || fsId,
        currentFsId: result.currentFsId || fsId,
        wasRedirected: result.wasRedirected || false,
        isDeleted: false, // API doesn't return deleted records
        newFsId: result.newFsId,
        survivingPersonName: result.person?.name,
      }
    });
  });

  // =============================================================================
  // LOCAL OVERRIDE ENDPOINTS
  // =============================================================================

  // GET /api/persons/:dbId/:personId/overrides - Get all overrides for a person
  personRoutes.get('/:dbId/:personId/overrides', async (req, res, next) => {
    const { personId } = req.params;

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    const overrides = await localOverrideService.getAllOverridesForPerson(canonical);

    res.json({
      success: true,
      data: overrides
    });
  });

  // PUT /api/persons/:dbId/:personId/override - Set or update an override
  personRoutes.put('/:dbId/:personId/override', async (req, res, next) => {
    const { personId } = req.params;
    const { entityType, entityId, fieldName, value, originalValue, reason, source } = req.body;

    if (!entityType || !fieldName) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: entityType, fieldName'
      });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    const resolvedEntityId = await resolveOverrideEntityId(entityType, entityId, fieldName, canonical);
    if (!resolvedEntityId) {
      return res.status(400).json({ success: false, error: 'Could not resolve entity ID' });
    }

    const override = await localOverrideService.setOverride(
      entityType,
      resolvedEntityId,
      fieldName,
      value,
      originalValue,
      { reason, source }
    );

    res.json({
      success: true,
      data: override
    });
  });

  // DELETE /api/persons/:dbId/:personId/override - Remove an override (revert to original)
  personRoutes.delete('/:dbId/:personId/override', async (req, res, next) => {
    const { personId } = req.params;
    const { entityType, entityId, fieldName } = req.body;

    if (!entityType || !fieldName) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: entityType, fieldName'
      });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    // Without an entityId, any source row for the event may hold the override.
    const allEventRows = entityType === 'vital_event' && !entityId;
    const target = allEventRows
      ? overrideEventType(fieldName)
      : await resolveOverrideEntityId(entityType, entityId, fieldName, canonical);
    if (!target) {
      return res.status(400).json({ success: false, error: 'Could not resolve entity ID' });
    }

    const removed = allEventRows
      ? await localOverrideService.removeVitalEventOverrides(canonical, target, fieldName)
      : await localOverrideService.removeOverride(entityType, target, fieldName);

    res.json({
      success: true,
      data: { removed }
    });
  });

  // POST /api/persons/:dbId/:personId/claim - Add a new claim (occupation, alias, etc.)
  personRoutes.post('/:dbId/:personId/claim', async (req, res, next) => {
    const { personId } = req.params;
    const { predicate, value } = req.body;

    if (!predicate || !value) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: predicate, value'
      });
    }

    if (!['occupation', 'alias', 'religion'].includes(predicate)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid predicate. Must be one of: occupation, alias, religion'
      });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    const claim = await localOverrideService.addClaim(canonical, predicate, value);

    res.json({
      success: true,
      data: claim
    });
  });

  // PUT /api/persons/:dbId/:personId/claim/:claimId - Update a claim
  personRoutes.put('/:dbId/:personId/claim/:claimId', async (req, res, next) => {
    const { personId, claimId } = req.params;
    const { value } = req.body;

    if (!value) {
      return res.status(400).json({
        success: false,
        error: 'Missing required field: value'
      });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    if (!await verifyClaimOwnership(claimId, canonical, res)) return;

    const updated = await localOverrideService.updateClaim(claimId, value);

    res.json({
      success: true,
      data: { updated }
    });
  });

  // DELETE /api/persons/:dbId/:personId/claim/:claimId - Delete a claim
  personRoutes.delete('/:dbId/:personId/claim/:claimId', async (req, res, next) => {
    const { personId, claimId } = req.params;

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    if (!await verifyClaimOwnership(claimId, canonical, res)) return;

    const deleted = await localOverrideService.deleteClaim(claimId);

    res.json({
      success: true,
      data: { deleted }
    });
  });

  // GET /api/persons/:dbId/:personId/claims - Get all claims for a person with override data
  personRoutes.get('/:dbId/:personId/claims', async (req, res, next) => {
    const { personId } = req.params;
    const predicate = req.query.predicate as string | undefined;

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    const claims = await localOverrideService.getClaimsForPerson(canonical, predicate);

    res.json({
      success: true,
      data: claims
    });
  });

  // =============================================================================
  // PROVIDER DATA "USE" ENDPOINTS
  // These endpoints allow users to explicitly apply data from provider cache
  // =============================================================================

  // POST /api/persons/:dbId/:personId/use-photo/:provider
  // Sets the provider's cached photo as the primary photo
  personRoutes.post('/:dbId/:personId/use-photo/:provider', async (req, res, next) => {
    const { personId, provider } = req.params;

    // Validate provider
    if (!BUILT_IN_PROVIDERS.includes(provider as BuiltInProvider)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid provider'
      });
    }

    await databaseService.assertWritable();
    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    requireFileId(canonical);

    // Find the provider photo
    const photo = findLocalPhoto(canonical, [provider as BuiltInProvider]);
    if (!photo) {
      return res.status(404).json({
        success: false,
        error: `No photo found for provider ${provider}. Download data from the provider first.`
      });
    }

    // Determine extension and destination path (primary photo has no suffix)
    const { path: sourcePath, extension: ext } = photo;
    const destPath = resolveInside(PHOTOS_DIR, `${canonical}.${ext}`);

    // Update augmentation to mark this provider's photo as primary
    const aug = await augmentationService.getAugmentation(canonical);
    if (aug) {
      await augmentationService.updateAugmentation(canonical, current => {
        current.photos.forEach(photo => { photo.isPrimary = photo.source === provider; });
      });
    }

    fs.copyFileSync(sourcePath, destPath);
    removeOtherPhotoExtension(canonical, 'generic', ext);
    logger.done('use-photo', `Set ${provider} photo as primary for ${canonical}`);

    res.json({
      success: true,
      data: {
        photoPath: destPath,
        provider,
        message: `${provider} photo set as primary`
      }
    });
  });

  // POST /api/persons/:dbId/:personId/use-parent
  // Creates parent_edge from provider cache data
  // Body: { parentType: 'father' | 'mother', provider: string }
  personRoutes.post('/:dbId/:personId/use-parent', async (req, res, next) => {
    const { personId } = req.params;
    const { parentType, provider } = req.body;

    // Validate inputs
    if (!parentType || !['father', 'mother'].includes(parentType)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid parentType. Must be "father" or "mother"'
      });
    }

    if (!provider || !BUILT_IN_PROVIDERS.includes(provider as BuiltInProvider)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid provider'
      });
    }

    const childCanonicalId = await resolveCanonicalOrFail(personId, res);
    if (!childCanonicalId) return;

    // Get the external ID for this person and provider
    const externalId = await idMappingService.getExternalId(childCanonicalId, provider as BuiltInProvider);
    if (!externalId) {
      return res.status(400).json({
        success: false,
        error: `Person has no ${provider} link`
      });
    }

    // Get cached provider data
    const cache = getCachedProviderData(provider as BuiltInProvider, externalId);
    if (!cache?.scrapedData) {
      return res.status(404).json({
        success: false,
        error: `No cached data found for ${provider}. Download data from the provider first.`
      });
    }

    // Get parent info from cache
    const parentExternalId = parentType === 'father' ? cache.scrapedData.fatherExternalId : cache.scrapedData.motherExternalId;
    const parentName = parentType === 'father' ? cache.scrapedData.fatherName : cache.scrapedData.motherName;
    const parentUrl = parentType === 'father' ? cache.scrapedData.fatherUrl : cache.scrapedData.motherUrl;

    if (!parentExternalId) {
      return res.status(404).json({
        success: false,
        error: `No ${parentType} found in ${provider} data`
      });
    }

    const [parent] = await relationshipService.linkProviderParents(childCanonicalId, provider, [{
      externalId: parentExternalId, name: parentName, role: parentType, url: parentUrl,
    }]);
    if (parent.status !== 'created') {
      return res.status(409).json({ success: false, error: `This person already has a ${parentType}` });
    }
    const parentCanonicalId = parent.personId;

    // Also add platform reference for the parent in augmentation data
    if (parentUrl) {
      await augmentationService.addPlatform(parentCanonicalId, provider as BuiltInProvider, parentUrl, parentExternalId, { registerIdentity: false });
    }

    res.json({
      success: true,
      data: {
        childId: childCanonicalId,
        parentId: parentCanonicalId,
        parentType,
        parentName: parentName || `Unknown ${parentType}`,
        provider,
        message: `${parentType} link created from ${provider} data`
      }
    });
  });

  // PUT /api/persons/:dbId/:personId/use-field
  // Apply a specific field value from provider as a local override
  // Body: { fieldName: string, provider: string, value: string }
  personRoutes.put('/:dbId/:personId/use-field', async (req, res, next) => {
    const { personId } = req.params;
    const { fieldName, provider, value } = req.body;

    if (!fieldName || !provider || value === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: fieldName, provider, value'
      });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    // Map field names to entity types and internal field names
    // Use the same keys as typed edits so both routes update the same row.
    const fieldMapping: Record<string, { entityType: string; internalField: string }> = {
      name: { entityType: 'person', internalField: 'display_name' },
      gender: { entityType: 'person', internalField: 'gender' },
      birthDate: { entityType: 'vital_event', internalField: 'birth_date' },
      birthPlace: { entityType: 'vital_event', internalField: 'birth_place' },
      deathDate: { entityType: 'vital_event', internalField: 'death_date' },
      deathPlace: { entityType: 'vital_event', internalField: 'death_place' },
    };

    if (!Object.hasOwn(fieldMapping, fieldName)) {
      return res.status(400).json({
        success: false,
        error: `Unsupported field: ${fieldName}. Use use-parent endpoint for parent fields.`
      });
    }

    const { entityType, internalField } = fieldMapping[fieldName];
    const entityId = await resolveOverrideEntityId(entityType, undefined, internalField, canonical);
    if (!entityId) {
      return res.status(400).json({ success: false, error: 'Could not resolve entity ID' });
    }

    // Create the override. An existing override keeps its first originalValue.
    const originalValue = await localOverrideService.getStoredValue(canonical, internalField);
    const override = await localOverrideService.setOverride(
      entityType,
      entityId,
      internalField,
      value,
      originalValue,
      { source: provider, reason: `Applied from ${provider}` }
    );

    logger.done('use-field', `Applied ${fieldName} from ${provider} for ${canonical}`);

    res.json({
      success: true,
      data: override
    });
  });

  /**
   * Check whether a person belongs to a given database.
   * Shared by link-relationship and unlink-relationship to prevent cross-database modifications.
   */
  async function isPersonInDatabase(personId: string, dbId: string): Promise<boolean> {
    return !!(await postgresService.queryOne<{ person_id: string }>(
      'SELECT person_id FROM database_membership WHERE db_id = @dbId AND person_id = @personId',
      { dbId, personId }
    ));
  }

  // POST /api/persons/:dbId/:personId/link-relationship
  // Link an existing person or create a new stub as parent/spouse/child
  // Body: { relationshipType: 'father'|'mother'|'spouse'|'child', targetId?: string, newPerson?: { name: string, gender?: string } }
  personRoutes.post('/:dbId/:personId/link-relationship', async (req, res) => {
    const { personId } = req.params;
    const { relationshipType, targetId, newPerson } = req.body;

    if (!relationshipType || !VALID_RELATIONSHIP_TYPES.includes(relationshipType)) {
      return res.status(400).json({ success: false, error: `Invalid relationshipType. Must be one of: ${VALID_RELATIONSHIP_TYPES.join(', ')}` });
    }

    // Normalize new-person name once and reject blank/whitespace-only values
    const trimmedNewPersonName =
      typeof newPerson?.name === 'string' ? newPerson.name.trim() : '';
    if (!targetId && !trimmedNewPersonName) {
      return res.status(400).json({ success: false, error: 'Provide either targetId (existing person) or newPerson.name (to create a stub)' });
    }

    if (!(await databaseService.isPostgresEnabled())) {
      return res.status(400).json({ success: false, error: 'PostgreSQL must be enabled for relationship linking' });
    }

    // Resolve route :dbId (which may be a legacy/FS ID) to the internal db_id
    // used by database_membership. Without this, callers passing a non-internal
    // identifier silently fail membership checks and create orphan rows.
    const dbId = await databaseService.resolveDbId(req.params.dbId);
    if (!dbId) {
      return res.status(404).json({ success: false, error: 'Database not found' });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    // Verify the source person belongs to this database
    if (!(await isPersonInDatabase(canonical, dbId))) {
      return res.status(403).json({ success: false, error: 'Person does not belong to the specified database' });
    }

    // Validate targetId format and existence + duplicate checks BEFORE any writes,
    // so 4xx responses don't leave behind orphaned stubs.
    let createdNew = false;
    let resolvedTargetId: string;
    let stubGender: 'male' | 'female' | 'unknown' = 'unknown';

    if (targetId) {
      if (!isCanonicalId(targetId)) {
        return res.status(400).json({ success: false, error: 'Invalid targetId format' });
      }
      if (targetId === canonical) {
        return res.status(400).json({ success: false, error: 'Cannot link a person to themselves' });
      }
      const existing = await postgresService.queryOne<{ person_id: string }>(
        'SELECT person_id FROM person WHERE person_id = @id',
        { id: targetId }
      );
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Target person not found' });
      }
      // Edge tables are not db-scoped, so an existing target must already be a
      // member of the same database — otherwise linking would silently leak
      // edges across databases. Importing across databases must be an explicit
      // action, not a side-effect of linking.
      if (!(await isPersonInDatabase(targetId, dbId))) {
        return res.status(403).json({ success: false, error: 'Target person does not belong to the specified database' });
      }
      resolvedTargetId = targetId;

      // Pre-check duplicate edges. Stubs can never collide so this only applies here.
      const dupError = await checkDuplicateEdge(canonical, resolvedTargetId, relationshipType);
      if (dupError) {
        return res.status(409).json({ success: false, error: dupError });
      }
    } else {
      // Validate and coerce gender to the DB CHECK constraint values
      const requestedGender = typeof newPerson.gender === 'string' ? newPerson.gender.toLowerCase() : '';
      stubGender =
        requestedGender === 'male' || requestedGender === 'female' || requestedGender === 'unknown'
          ? requestedGender
          : relationshipType === 'father'
            ? 'male'
            : relationshipType === 'mother'
              ? 'female'
              : 'unknown';
      createdNew = true;
      resolvedTargetId = ''; // assigned inside the transaction below
    }

    // For child links, look up parent role from current person's gender (read-only)
    let childParentRole = 'parent';
    if (relationshipType === 'child') {
      const row = await postgresService.queryOne<{ gender: string }>(
        'SELECT gender FROM person WHERE person_id = @id',
        { id: canonical }
      );
      childParentRole = row?.gender === 'female' ? 'mother' : row?.gender === 'male' ? 'father' : 'parent';
    }

    // Single transaction wraps stub creation + edge insertion + membership so a
    // failure anywhere rolls back all writes. Edge inserts use ON CONFLICT DO NOTHING
    // to defend against a race between the pre-check and the write. The
    // membership insert is performed AFTER confirming the edge was actually new,
    // so a 409 response from a race never mutates state. Stubs use fresh ULIDs
    // so their edge insert can never collide; for the existing-target case the
    // pre-check usually catches duplicates and the ON CONFLICT handles the rest.
    let edgeInserted = false;
    await postgresService.transaction(async tx => {
      await lockPostgresRebuild(tx);
      await tx.queryOne('SELECT db_id FROM database_info WHERE db_id = @dbId FOR UPDATE', { dbId });
      if (createdNew) {
        resolvedTargetId = await idMappingService.createPersonStub(trimmedNewPersonName, { gender: stubGender }, tx);
      }

      const { entityType, firstId, secondId } = relationshipPair(canonical, resolvedTargetId, relationshipType);
      const edgeResult = entityType === 'spouse_edge'
        ? await tx.run(
          `INSERT INTO spouse_edge (person1_id, person2_id, source, confidence)
           VALUES (@p1, @p2, 'manual', 1.0) ON CONFLICT DO NOTHING`,
          { p1: firstId, p2: secondId }
        )
        : await tx.run(
          `INSERT INTO parent_edge (child_id, parent_id, parent_role, source, confidence)
           VALUES (@childId, @parentId, @role, 'manual', 1.0) ON CONFLICT DO NOTHING`,
          { childId: firstId, parentId: secondId, role: relationshipType === 'child' ? childParentRole : relationshipType }
        );
      edgeInserted = (edgeResult.rowCount ?? 0) > 0;
      if (!edgeInserted) return;

      if (!createdNew) {
        await tx.run(
          `DELETE FROM local_override
           WHERE entity_type = @entityType AND entity_id = @entityId AND field_name = 'removed'`,
          { entityType, entityId: `${firstId}:${secondId}` }
        );
      } else {
        // Existing targets are already required to be members of this database.
        await tx.run(
          'INSERT INTO database_membership (db_id, person_id) VALUES (@dbId, @personId)',
          { dbId, personId: resolvedTargetId }
        );
        await tx.run(
          `UPDATE database_info
           SET person_count = (SELECT COUNT(*) FROM database_membership WHERE db_id = @dbId)
           WHERE db_id = @dbId`,
          { dbId }
        );
      }
    });

    if (!edgeInserted) {
      return res.status(409).json({ success: false, error: 'This relationship already exists' });
    }

    if (createdNew) {
      logger.done('link-relationship', `Created person stub ${resolvedTargetId}`);
    }
    logger.done('link-relationship', `Linked ${relationshipType}: ${canonical} ↔ ${resolvedTargetId}`);

    res.json({
      success: true,
      data: {
        personId: canonical,
        targetId: resolvedTargetId,
        relationshipType,
        createdNew,
      }
    });
  });

  /**
   * Pre-check whether a relationship edge already exists between two persons.
   * Returns an error message if a duplicate exists, otherwise null.
   */
  async function checkDuplicateEdge(
    canonicalId: string,
    targetId: string,
    relationshipType: string
  ): Promise<string | null> {
    if (relationshipType === 'father' || relationshipType === 'mother') {
      const existing = await postgresService.queryOne<{ id: number }>(
        'SELECT id FROM parent_edge WHERE child_id = @childId AND parent_id = @parentId',
        { childId: canonicalId, parentId: targetId }
      );
      return existing ? 'This parent relationship already exists' : null;
    }
    if (relationshipType === 'spouse') {
      const [p1, p2] = canonicalId < targetId ? [canonicalId, targetId] : [targetId, canonicalId];
      const existing = await postgresService.queryOne<{ id: number }>(
        'SELECT id FROM spouse_edge WHERE person1_id = @p1 AND person2_id = @p2',
        { p1, p2 }
      );
      return existing ? 'This spouse relationship already exists' : null;
    }
    if (relationshipType === 'child') {
      const existing = await postgresService.queryOne<{ id: number }>(
        'SELECT id FROM parent_edge WHERE child_id = @childId AND parent_id = @parentId',
        { childId: targetId, parentId: canonicalId }
      );
      return existing ? 'This child relationship already exists' : null;
    }
    return null;
  }

  // DELETE /api/persons/:dbId/:personId/unlink-relationship
  // Remove a relationship between two people
  // Body: { relationshipType: 'father'|'mother'|'spouse'|'child', targetId: string }
  personRoutes.delete('/:dbId/:personId/unlink-relationship', async (req, res) => {
    const { personId } = req.params;
    const { relationshipType, targetId } = req.body;

    if (!relationshipType || !VALID_RELATIONSHIP_TYPES.includes(relationshipType) || !targetId) {
      return res.status(400).json({ success: false, error: 'relationshipType and targetId are required' });
    }

    if (!isCanonicalId(targetId)) {
      return res.status(400).json({ success: false, error: 'Invalid targetId format' });
    }

    if (!(await databaseService.isPostgresEnabled())) {
      return res.status(400).json({ success: false, error: 'PostgreSQL must be enabled' });
    }

    // Resolve route :dbId (which may be a legacy/FS ID) to internal db_id
    const dbId = await databaseService.resolveDbId(req.params.dbId);
    if (!dbId) {
      return res.status(404).json({ success: false, error: 'Database not found' });
    }

    const canonical = await resolveCanonicalOrFail(personId, res);
    if (!canonical) return;

    // Verify both persons belong to this database before modifying edges.
    // The membership pre-checks below are sufficient to scope deletes — no
    // redundant EXISTS guards needed in the DELETE statements themselves.
    if (!(await isPersonInDatabase(canonical, dbId))) {
      return res.status(403).json({ success: false, error: 'Person does not belong to the specified database' });
    }
    if (!(await isPersonInDatabase(targetId, dbId))) {
      return res.status(403).json({ success: false, error: 'Target person does not belong to the specified database' });
    }

    const { entityType, firstId, secondId } = relationshipPair(canonical, targetId, relationshipType);
    const deleted = await postgresService.transaction(async tx => {
      // Rebuilds read removal overrides before writing edges. Hold the same
      // lock until the edge deletion and override are both visible.
      await lockPostgresRebuild(tx);
      const result = entityType === 'spouse_edge'
        ? await tx.run(
          `DELETE FROM spouse_edge
           WHERE (person1_id = @a AND person2_id = @b) OR (person1_id = @b AND person2_id = @a)`,
          { a: firstId, b: secondId }
        )
        : await tx.run(
          'DELETE FROM parent_edge WHERE child_id = @childId AND parent_id = @parentId',
          { childId: firstId, parentId: secondId }
        );
      if (!result.rowCount) return false;

      await tx.run(
        `INSERT INTO local_override (override_id, entity_type, entity_id, field_name, override_value)
         VALUES (@overrideId, @entityType, @entityId, 'removed', 'true')
         ON CONFLICT (entity_type, entity_id, field_name) DO NOTHING`,
        { overrideId: ulid(), entityType, entityId: `${firstId}:${secondId}` }
      );
      return true;
    });

    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Relationship not found' });
    }

    logger.done('unlink-relationship', `Unlinked ${relationshipType}: ${canonical} ↔ ${targetId}`);

    res.json({ success: true, data: { personId: canonical, targetId, relationshipType } });
  });

  return personRoutes;
};

export const personRoutes = createPersonRoutes();
