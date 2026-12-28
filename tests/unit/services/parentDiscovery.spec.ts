import { afterEach, expect, it, vi } from 'vitest';
import { postgresService } from '../../../server/src/db/postgres.service.js';
import { augmentationService } from '../../../server/src/services/augmentation.service.js';
import { browserService } from '../../../server/src/services/browser.service.js';
import { databaseService } from '../../../server/src/services/database.service.js';
import { idMappingService } from '../../../server/src/services/id-mapping.service.js';
import { parentDiscoveryService } from '../../../server/src/services/parent-discovery.service.js';
import { providerService } from '../../../server/src/services/provider.service.js';

afterEach(() => vi.restoreAllMocks());

it('reports a missing Ancestry tree number before opening a browser page', async () => {
  vi.spyOn(idMappingService, 'resolveId').mockResolvedValue('child');
  vi.spyOn(idMappingService, 'getExternalId')
    .mockResolvedValueOnce('ancestry-child')
    .mockResolvedValueOnce(null);
  vi.spyOn(postgresService, 'queryAll').mockResolvedValue([
    { parent_id: 'parent', parent_role: 'father' },
  ]);
  vi.spyOn(databaseService, 'getPerson').mockRejectedValue(new Error('No cached parent'));
  vi.spyOn(augmentationService, 'getAugmentation').mockResolvedValue(null);
  const authenticate = vi.spyOn(providerService, 'ensureAuthenticated')
    .mockRejectedValue(new Error('Unexpected authentication'));
  const openPage = vi.spyOn(browserService, 'getWorkerPage')
    .mockRejectedValue(new Error('Unexpected navigation'));

  const result = await parentDiscoveryService.discoverParentIds('db', 'child', 'ancestry');

  expect(result.error).toBe("This person's Ancestry link has no tree number");
  expect(result.skipped).toEqual([]);
  expect(authenticate).not.toHaveBeenCalled();
  expect(openPage).not.toHaveBeenCalled();
});
