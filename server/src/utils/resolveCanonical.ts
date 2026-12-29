import type { Response } from '../lib/http.ts';
import { idMappingService } from '../services/id-mapping.service.ts';
import { isCanonicalId } from './validation.ts';

/**
 * Resolve a personId (which may be an external ID) to a canonical ULID.
 * If the result is not a valid canonical ID, sends a 404 response and returns null.
 * The caller should return early when null is returned.
 */
export async function resolveCanonicalOrFail(
  personId: string,
  res: Response,
  mappingService: typeof idMappingService = idMappingService,
): Promise<string | null> {
  const canonical = await mappingService.resolveId(personId, 'familysearch') || personId;

  if (!isCanonicalId(canonical)) {
    res.status(404).json({
      success: false,
      error: 'Person not found in canonical database',
    });
    return null;
  }

  return canonical;
}
