import { afterEach, expect, it, vi } from 'vitest';
import { postgresService } from '../../../server/src/db/postgres.service.ts';
import { augmentationService } from '../../../server/src/services/augmentation.service.ts';
import { browserService } from '../../../server/src/services/browser.service.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { idMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { parentDiscoveryService } from '../../../server/src/services/parent-discovery.service.ts';
import { providerService } from '../../../server/src/services/provider.service.ts';
import { familySearchScraper } from '../../../server/src/services/scrapers/familysearch.scraper.ts';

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

async function discoverFather(localName: string | null, providerName: string) {
  vi.spyOn(idMappingService, 'resolveId').mockResolvedValue('child');
  vi.spyOn(idMappingService, 'getExternalId')
    .mockResolvedValueOnce('fs-child')
    .mockResolvedValueOnce(null);
  vi.spyOn(postgresService, 'queryAll').mockResolvedValue([
    { parent_id: 'father', parent_role: 'father' },
  ]);
  vi.spyOn(databaseService, 'getPerson').mockResolvedValue(localName ? { id: 'father', name: localName } as never : null);
  vi.spyOn(providerService, 'ensureAuthenticated').mockResolvedValue({ authenticated: true } as never);
  vi.spyOn(browserService, 'getWorkerPage').mockResolvedValue({} as never);
  vi.spyOn(familySearchScraper, 'extractParentIds').mockResolvedValue({
    fatherId: 'fs-father', fatherName: providerName,
  } as never);
  const register = vi.spyOn(idMappingService, 'registerExternalId').mockResolvedValue(undefined as never);
  const addPlatform = vi.spyOn(augmentationService, 'addPlatform').mockResolvedValue(undefined as never);

  const result = await parentDiscoveryService.discoverParentIds('db', 'child', 'familysearch');
  return { result, register, addPlatform };
}

it('skips a parent whose known names do not match before registering or linking', async () => {
  const { result, register, addPlatform } = await discoverFather('Alfred Example', 'Zebedee Unrelated');

  expect(result.discovered).toEqual([]);
  expect(result.skipped).toEqual([{
    parentId: 'father', parentRole: 'father', reason: 'name_mismatch_below_threshold',
    localName: 'Alfred Example', providerName: 'Zebedee Unrelated',
  }]);
  expect(register).not.toHaveBeenCalled();
  expect(addPlatform).not.toHaveBeenCalled();
});

it('links a parent when the known names match', async () => {
  const { result, register, addPlatform } = await discoverFather('Alfred Example', 'Alfred Example');

  expect(result.discovered).toHaveLength(1);
  expect(result.discovered[0].nameMatch).toBe(true);
  expect(register).toHaveBeenCalledOnce();
  expect(addPlatform).toHaveBeenCalledOnce();
});

it('links a parent when either name is unknown', async () => {
  const { result, register, addPlatform } = await discoverFather(null, 'Alfred Example');

  expect(result.discovered).toHaveLength(1);
  expect(result.discovered[0].nameMatch).toBe(false);
  expect(register).toHaveBeenCalledOnce();
  expect(addPlatform).toHaveBeenCalledOnce();
});
