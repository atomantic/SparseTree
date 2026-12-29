import type { Page } from 'playwright';
import { ancestryScraper } from '../../../server/src/services/scrapers/ancestry.scraper.js';
import { wikiTreeScraper } from '../../../server/src/services/scrapers/wikitree.scraper.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  page: {
    goto: vi.fn(),
    url: vi.fn(),
    waitForTimeout: vi.fn(),
    close: vi.fn(),
  },
  scraper: {
    scrapePersonById: vi.fn(),
  },
  browserService: {
    isConnected: vi.fn(),
    createPage: vi.fn(),
  },
  augmentationService: {
    getAugmentation: vi.fn(),
    saveAugmentation: vi.fn(),
    addPlatform: vi.fn(),
  },
  idMappingService: {
    resolveId: vi.fn(),
    getExternalId: vi.fn(),
    registerMissingExternalId: vi.fn(),
  },
  databaseService: {
    getPerson: vi.fn(),
  },
  logger: {
    browser: vi.fn(),
    data: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
  fs: {
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    statSync: vi.fn(),
    writeFileSync: vi.fn(),
    unlinkSync: vi.fn(),
  },
  getCachedProviderData: vi.fn<(...args: unknown[]) => { scrapedData: Record<string, unknown> } | null>(() => null),
  downloadImage: vi.fn(),
  hasLocalPhoto: vi.fn(() => false),
  removeOtherPhotoExtension: vi.fn(),
  ensureDir: vi.fn(),
}));

vi.mock('fs', () => ({ default: { ...mocks.fs, mkdirSync: vi.fn() } }));

vi.mock('../../../server/src/services/browser.service.js', () => ({
  browserService: mocks.browserService,
}));

vi.mock('../../../server/src/services/scrapers/index.js', () => ({
  getScraper: vi.fn(() => mocks.scraper),
  getProviderInfo: vi.fn(provider => ({ displayName: provider === 'ancestry' ? 'Ancestry' : 'WikiTree' })),
}));

vi.mock('../../../server/src/services/augmentation.service.js', () => ({
  augmentationService: mocks.augmentationService,
}));

vi.mock('../../../server/src/services/id-mapping.service.js', () => ({
  idMappingService: mocks.idMappingService,
}));

vi.mock('../../../server/src/services/database.service.js', () => ({
  databaseService: mocks.databaseService,
}));


vi.mock('../../../server/src/services/familysearch-refresh.service.js', () => ({
  familySearchRefreshService: {},
}));

vi.mock('../../../server/src/lib/familysearch/index.js', () => ({
  json2person: vi.fn(),
}));

vi.mock('../../../server/src/lib/logger.js', () => ({
  logger: mocks.logger,
}));

vi.mock('../../../server/src/services/local-override.service.js', () => ({
  localOverrideService: {},
}));

vi.mock('../../../server/src/utils/applyOverrides.js', () => ({
  applyLocalOverrides: vi.fn(),
}));

vi.mock('../../../server/src/utils/paths.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../server/src/utils/paths.js')>(),
  PHOTOS_DIR: '/tmp/sparsetree-test-photos',
  PROVIDER_CACHE_DIR: '/tmp/sparsetree-test-provider-cache',
  hasLocalPhoto: mocks.hasLocalPhoto,
  removeOtherPhotoExtension: mocks.removeOtherPhotoExtension,
  ensureDir: mocks.ensureDir,
}));

vi.mock('../../../server/src/utils/downloadImage.js', () => ({
  downloadImage: mocks.downloadImage,
}));

vi.mock('../../../server/src/utils/providerCache.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../server/src/utils/providerCache.js')>(),
  getPhotoSuffix: vi.fn(() => '-ancestry'),
  getCachedProviderData: mocks.getCachedProviderData,
}));

vi.mock('../../../server/src/utils/normalizePhotoUrl.js', () => ({
  normalizePhotoUrl: vi.fn((url: string) => url),
}));

const { multiPlatformComparisonService } = await import(
  '../../../server/src/services/multi-platform-comparison.service.js'
);

const getProviderData = () =>
  multiPlatformComparisonService.getProviderData('person-1', 'ancestry', true, 'db-1');
const getProviderDataWithoutForceRefresh = () =>
  multiPlatformComparisonService.getProviderData('person-1', 'ancestry', false, 'db-1');

function expectNoPartialMutation(): void {
  expect(mocks.fs.writeFileSync).not.toHaveBeenCalled();
  expect(mocks.fs.unlinkSync).not.toHaveBeenCalled();
  expect(mocks.downloadImage).not.toHaveBeenCalled();
  expect(mocks.augmentationService.saveAugmentation).not.toHaveBeenCalled();
  expect(mocks.augmentationService.addPlatform).not.toHaveBeenCalled();
  expect(mocks.idMappingService.registerMissingExternalId).not.toHaveBeenCalled();
}

describe('multiPlatformComparisonService.getProviderData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.browserService.isConnected.mockReturnValue(true);
    mocks.browserService.createPage.mockResolvedValue(mocks.page);
    mocks.databaseService.getPerson.mockResolvedValue(null);
    const photoUrl = 'https://example.test/saved-photo.jpg';
    mocks.augmentationService.getAugmentation.mockReturnValue({
      personId: 'person-1',
      platforms: [
        {
          platform: 'ancestry',
          externalId: 'ancestry-1',
          url: 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts',
          photoUrl,
        },
      ],
      photos: [{ source: 'ancestry', url: photoUrl, localPath: 'person-1-ancestry.jpg' }],
    });
    mocks.idMappingService.resolveId.mockReturnValue(null);
    mocks.fs.existsSync.mockReturnValue(true);
    mocks.page.goto.mockResolvedValue(null);
    mocks.page.url.mockReturnValue('https://www.ancestry.com/family-tree/person/tree/123/person/456/facts');
    mocks.page.waitForTimeout.mockResolvedValue(undefined);
    mocks.page.close.mockResolvedValue(undefined);
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: 'ancestry-1',
      provider: 'ancestry',
      name: 'Example Person',
      scrapedAt: '2026-08-30T00:00:00.000Z',
    });
  });

  it('registers a scraped parent identity only for a matching local name', async () => {
    const people: Record<string, { name?: string; parents?: string[] }> = {
      'person-1': { parents: ['father', 'mother'] },
      father: { name: 'Example Father' },
      mother: { name: 'Example Mother' },
    };
    mocks.databaseService.getPerson.mockImplementation(async (_dbId: string, personId: string) => people[personId]);
    mocks.idMappingService.registerMissingExternalId.mockResolvedValue(true);
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: '456', name: 'Example Child',
      fatherExternalId: '789', fatherName: ' Example Fáther ',
      motherExternalId: '790', motherName: 'Unrelated Profile',
    });

    await getProviderData();

    const fatherUrl = 'https://www.ancestry.com/family-tree/person/tree/123/person/789/facts';
    expect(mocks.idMappingService.registerMissingExternalId).toHaveBeenCalledExactlyOnceWith('father', 'ancestry', '789', fatherUrl);
    expect(mocks.augmentationService.addPlatform).toHaveBeenCalledExactlyOnceWith('father', 'ancestry', fatherUrl, '789', { registerIdentity: false });
  });

  it('refreshes only the mother when the local father is unknown', async () => {
    const people: Record<string, { name: string; parents?: (string | null)[] }> = {
      'person-1': { name: 'Example Child', parents: [null, 'mother'] },
      mother: { name: 'Example Mother' },
    };
    mocks.databaseService.getPerson.mockImplementation(async (_dbId: string, personId: string) => people[personId]);
    mocks.idMappingService.registerMissingExternalId.mockResolvedValue(true);
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: '456', name: 'Example Child',
      fatherExternalId: '789', fatherName: 'Example Father',
      motherExternalId: '790', motherName: 'Example Mother',
    });

    await getProviderData();

    const motherUrl = 'https://www.ancestry.com/family-tree/person/tree/123/person/790/facts';
    expect(mocks.idMappingService.registerMissingExternalId).toHaveBeenCalledExactlyOnceWith('mother', 'ancestry', '790', motherUrl);
    expect(mocks.augmentationService.addPlatform).toHaveBeenCalledExactlyOnceWith('mother', 'ancestry', motherUrl, '790', { registerIdentity: false });
  });

  it('closes the page and preserves the navigation error when Ancestry setup fails', async () => {
    const navigationError = new Error('navigation unavailable');
    mocks.page.goto.mockRejectedValue(navigationError);
    mocks.page.close.mockRejectedValue(new Error('browser disconnected'));

    await expect(getProviderData()).rejects.toBe(navigationError);

    expect(mocks.scraper.scrapePersonById).not.toHaveBeenCalled();
    expect(mocks.page.close).toHaveBeenCalledTimes(1);
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'compare',
      'Failed to close scrape page for ancestry/ancestry-1: browser disconnected'
    );
    expectNoPartialMutation();
  });

  it.each([404, 503])('keeps saved data and photos when the Ancestry link returns HTTP %s', async (status) => {
    mocks.page.goto.mockResolvedValue({ ok: () => false, status: () => status });

    await expect(getProviderData()).rejects.toThrow(`Ancestry profile request failed (HTTP ${status})`);

    expect(mocks.scraper.scrapePersonById).not.toHaveBeenCalled();
    expect(mocks.page.close).toHaveBeenCalledTimes(1);
    expectNoPartialMutation();
  });

  it('closes the page and preserves the sign-in error after an Ancestry redirect', async () => {
    mocks.page.url.mockReturnValue('https://www.ancestry.com/account/signin');
    mocks.scraper.scrapePersonById.mockImplementationOnce(ancestryScraper.scrapePersonById);

    await expect(getProviderData()).rejects.toThrow('Not authenticated - please log in to Ancestry');

    expect(mocks.page.close).toHaveBeenCalledTimes(1);
    expectNoPartialMutation();
  });

  it('keeps saved data and photos when the profile has no name', async () => {
    mocks.scraper.scrapePersonById.mockResolvedValueOnce({ name: '  ' });

    await expect(getProviderData()).rejects.toThrow('Ancestry profile has no person name');

    expect(mocks.page.close).toHaveBeenCalledTimes(1);
    expectNoPartialMutation();
  });

  it('removes the old provider photo when a valid profile has no photo', async () => {
    const augmentation = await mocks.augmentationService.getAugmentation('person-1');

    await expect(getProviderData()).resolves.toMatchObject({ scrapedData: { name: 'Example Person' } });

    expect(mocks.fs.unlinkSync).toHaveBeenCalledWith('/tmp/sparsetree-test-photos/person-1-ancestry.jpg');
    expect(augmentation.photos).toEqual([]);
    expect(augmentation.platforms[0].photoUrl).toBeUndefined();
    expect(mocks.augmentationService.saveAugmentation).toHaveBeenCalledWith(augmentation);
    expect(mocks.fs.writeFileSync).toHaveBeenCalled();
  });

  it('uses the shared local-photo lookup before downloading an existing provider photo', async () => {
    mocks.hasLocalPhoto.mockReturnValue(true);
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: 'ancestry-1',
      provider: 'ancestry',
      name: 'Example Person',
      photoUrl: 'https://example.test/photo.jpg',
      scrapedAt: '2026-08-30T00:00:00.000Z',
    });

    await getProviderDataWithoutForceRefresh();

    expect(mocks.hasLocalPhoto).toHaveBeenCalledWith('person-1', 'ancestry');
    expect(mocks.downloadImage).not.toHaveBeenCalled();
  });

  it('removes the alternate provider-photo extension after a successful refresh', async () => {
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: 'ancestry-1',
      provider: 'ancestry',
      name: 'Example Person',
      photoUrl: 'https://example.test/photo.png',
      scrapedAt: '2026-08-30T00:00:00.000Z',
    });
    mocks.downloadImage.mockResolvedValue(undefined);
    mocks.fs.existsSync.mockReturnValue(true);

    await getProviderData();

    expect(mocks.removeOtherPhotoExtension).toHaveBeenCalledWith('person-1', 'ancestry', 'png');
  });

  it('caches scraped Ancestry data after the photo download times out', async () => {
    const scrapedData = {
      externalId: 'ancestry-1',
      provider: 'ancestry',
      name: 'Example Person',
      photoUrl: 'https://example.test/photo.jpg',
      scrapedAt: '2026-08-30T00:00:00.000Z',
    };
    const { signal } = new AbortController();
    mocks.scraper.scrapePersonById.mockResolvedValue(scrapedData);
    mocks.downloadImage.mockRejectedValue(new DOMException('Photo download timed out', 'TimeoutError'));

    await expect(multiPlatformComparisonService.refreshFromProvider('db-1', 'person-1', 'ancestry', signal))
      .resolves.toMatchObject({ scrapedData });
    expect(mocks.downloadImage).toHaveBeenCalledWith(scrapedData.photoUrl, expect.any(String), signal);
    expect(mocks.fs.writeFileSync).toHaveBeenCalled();
  });

  it('propagates cancellation during the Ancestry photo download', async () => {
    const controller = new AbortController();
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: 'ancestry-1',
      provider: 'ancestry',
      name: 'Example Person',
      photoUrl: 'https://example.test/photo.jpg',
      scrapedAt: '2026-08-30T00:00:00.000Z',
    });
    mocks.downloadImage.mockImplementationOnce(async () => {
      controller.abort();
      controller.signal.throwIfAborted();
    });

    await expect(multiPlatformComparisonService.refreshFromProvider('db-1', 'person-1', 'ancestry', controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.fs.writeFileSync).not.toHaveBeenCalled();
  });

  it('keeps the alternate provider-photo extension when a refresh download fails', async () => {
    mocks.scraper.scrapePersonById.mockResolvedValue({
      externalId: 'ancestry-1',
      provider: 'ancestry',
      name: 'Example Person',
      photoUrl: 'https://example.test/photo.png',
      scrapedAt: '2026-08-30T00:00:00.000Z',
    });
    mocks.downloadImage.mockRejectedValue(new Error('network failed'));
    mocks.fs.existsSync.mockReturnValue(true);

    await getProviderData();

    expect(mocks.removeOtherPhotoExtension).not.toHaveBeenCalled();
  });
});

describe('provider person navigation', () => {
  it.each([
    { scraper: ancestryScraper, displayName: 'Ancestry', status: 404 },
    { scraper: ancestryScraper, displayName: 'Ancestry', status: 503 },
    { scraper: wikiTreeScraper, displayName: 'WikiTree', status: 404 },
    { scraper: wikiTreeScraper, displayName: 'WikiTree', status: 503 },
  ])('rejects HTTP $status from $scraper.displayName before parsing', async ({ scraper, displayName, status }) => {
    const page = {
      url: () => 'https://www.ancestry.com/family-tree/tree/123',
      goto: vi.fn().mockResolvedValue({ ok: () => false, status: () => status }),
      waitForTimeout: vi.fn(),
    };

    await expect(scraper.scrapePersonById(page as unknown as Page, '456'))
      .rejects.toThrow(`${displayName} profile request failed (HTTP ${status})`);
    expect(page.waitForTimeout).not.toHaveBeenCalled();
  });
});

describe('multiPlatformComparisonService.compareAcrossPlatforms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.augmentationService.getAugmentation.mockReturnValue({
      platforms: [{ platform: 'ancestry', externalId: 'ancestry-1' }],
    });
    mocks.idMappingService.getExternalId.mockResolvedValue(null);
  });

  it.each([
    ['place', 'Texas, United States', 'Dallas, Texas, United States', 'more_detail'],
    ['place', 'Dallas, Texas, United States', 'Texas, USA', 'match'],
    ['place', 'Ohio, United States', 'Dallas, Texas, United States', 'different'],
    ['place', 'Texarkana', 'Texas', 'different'],
    ['date', '1933', '29 August 1933', 'more_detail'],
    ['date', '29 August 1933', '1933', 'match'],
    ['date', '1933', 'August 1933', 'more_detail'],
    ['date', '1933-08', '29 August 1933', 'more_detail'],
    ['date', 'August 29, 1933', '1933-8', 'match'],
    ['date', '29 August 1933', '1933-08-29', 'match'],
    ['date', '1933-07', '29 August 1933', 'different'],
    ['date', '1933', 'before 1933', 'different'],
    ['date', 'before 1933', '1933', 'different'],
    ['date', '1933-08', '1933-08-39', 'different'],
  ] as const)('compares birth %s %s against %s as %s', async (kind, local, provider, status) => {
    mocks.databaseService.getPerson.mockResolvedValue({ birth: { [kind]: local } });
    mocks.getCachedProviderData.mockReturnValueOnce({ scrapedData: { birth: { [kind]: provider } } });

    const comparison = await multiPlatformComparisonService.compareAcrossPlatforms('db-1', 'person-1');
    const fieldName = kind === 'date' ? 'birthDate' : 'birthPlace';
    expect(comparison.fields.find(field => field.fieldName === fieldName)?.providerValues.ancestry.status).toBe(status);
    expect(comparison.summary.differingFields).toBe(status === 'different' ? 1 : 0);
  });

  it.each([
    ['John Smith', 'John Adam Smith', 'more_detail'],
    ['John Adam Smith', 'John Smith', 'match'],
    ['John Smith', 'Mary John Smith', 'different'],
    ['John Smith', 'Mary Smith', 'different'],
    ['Mary John Smith', 'John Smith', 'different'],
    ['John Adam Blake Smith', 'John Blake Adam Lee Smith', 'different'],
    ['John Adam Smith', 'John Blake Adam Lee Smith', 'more_detail'],
  ] as const)('compares name %s against %s as %s', async (local, provider, status) => {
    mocks.databaseService.getPerson.mockResolvedValue({ name: local });
    mocks.getCachedProviderData.mockReturnValueOnce({ scrapedData: { name: provider } });

    const comparison = await multiPlatformComparisonService.compareAcrossPlatforms('db-1', 'person-1');
    expect(comparison.fields.find(field => field.fieldName === 'name')?.providerValues.ancestry.status).toBe(status);
    expect(comparison.summary.differingFields).toBe(status === 'different' ? 1 : 0);
  });

  it.each([
    ['occupations', ['Carpenter', 'Farmer'], [' farmer '], 'match'],
    ['occupations', ['Farmer'], ['Farm'], 'different'],
    ['alternateNames', ['Smith, John', 'John Jones'], ['Smith, John'], 'match'],
    ['alternateNames', ['Smith, John'], ['John'], 'different'],
  ] as const)('compares %s as whole list entries', async (fieldName, local, provider, status) => {
    mocks.databaseService.getPerson.mockResolvedValue({ [fieldName]: local });
    mocks.getCachedProviderData.mockReturnValueOnce({ scrapedData: { [fieldName]: provider } });

    const comparison = await multiPlatformComparisonService.compareAcrossPlatforms('db-1', 'person-1');
    expect(comparison.fields.find(field => field.fieldName === fieldName)?.providerValues.ancestry.status).toBe(status);
  });
});
