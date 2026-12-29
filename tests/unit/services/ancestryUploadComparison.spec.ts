import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { ancestryUploadService } from '../../../server/src/services/ancestry-upload.service.js';
import { augmentationService } from '../../../server/src/services/augmentation.service.js';
import { browserService } from '../../../server/src/services/browser.service.js';
import { idMappingService } from '../../../server/src/services/id-mapping.service.js';
import { personService } from '../../../server/src/services/person.service.js';
import { DATA_DIR, PHOTOS_DIR } from '../../../server/src/utils/paths.js';
import { getCachedProviderData, saveProviderCache } from '../../../server/src/utils/providerCache.js';

vi.mock(import('../../../server/src/utils/paths.js'), async importOriginal => {
  const actual = await importOriginal();
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dataDir = await mkdtemp(join(tmpdir(), 'sparsetree-ancestry-upload-'));
  return {
    ...actual,
    DATA_DIR: dataDir,
    PHOTOS_DIR: join(dataDir, 'photos'),
    PROVIDER_CACHE_DIR: join(dataDir, 'provider-cache'),
  };
});

const url = 'https://www.ancestry.com/family-tree/person/tree/12/person/34/facts';
const scrapedAt = '2024-07-01T00:00:00.000Z';
const sourcePhoto = join(PHOTOS_DIR, 'person-familysearch.webp');
const ancestryPhoto = join(PHOTOS_DIR, 'person-ancestry.webp');
const compare = () => ancestryUploadService.compareForUpload('db', 'person');
const getPerson = () => ({
  id: 'person',
  name: 'Example Person',
  birth: { date: '8 November 1878', place: 'New Birth Place' },
  death: { date: 'About 1950', place: 'New Death Place' },
  living: false,
  parents: [],
  children: [],
  lifespan: '',
});

function saveAncestryData(birthDate: string) {
  saveProviderCache({
    personId: 'person',
    provider: 'ancestry',
    externalId: '34',
    scrapedAt,
    sourceUrl: url,
    scrapedData: {
      externalId: '34',
      provider: 'ancestry',
      name: '  example  PERSON ',
      birth: { date: birthDate, place: 'Old Birth Place' },
      death: { date: ' about  1950 ', place: 'Old Death Place' },
      alternateNames: ['Previous Name'],
      sourceUrl: url,
      scrapedAt,
    },
  });
}

function mockFactsPage(saveError?: string): Page {
  const button = { click: vi.fn() };
  return {
    url: () => url,
    waitForTimeout: vi.fn(),
    waitForSelector: vi.fn().mockResolvedValue({}),
    close: vi.fn(),
    $: vi.fn((selector: string) => {
      if (selector.includes('.errorMessage')) {
        return saveError ? { textContent: vi.fn().mockResolvedValue(saveError) } : null;
      }
      return button;
    }),
  } as unknown as Page;
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await rm(DATA_DIR, { recursive: true, force: true });
  await mkdir(PHOTOS_DIR, { recursive: true });
  vi.spyOn(idMappingService, 'resolveId').mockResolvedValue('person');
  vi.spyOn(augmentationService, 'getAugmentation').mockResolvedValue({
    platforms: [{ platform: 'ancestry', externalId: '34', url }],
  } as Awaited<ReturnType<typeof augmentationService.getAugmentation>>);
  vi.spyOn(personService, 'getPerson').mockResolvedValue(getPerson());
});

afterAll(async () => {
  vi.restoreAllMocks();
  await rm(DATA_DIR, { recursive: true, force: true });
});

it('matches equivalent dates and normalized text while preserving date precision', async () => {
  saveAncestryData('8 Nov 1878');
  expect((await compare()).differences.map(field => field.field)).toEqual(['birthPlace', 'deathPlace']);

  saveAncestryData('1878');
  expect((await compare()).differences.map(field => field.field)).toEqual(['birthDate', 'birthPlace', 'deathPlace']);
});

it('remembers a saved field and copied photo while keeping a failed field available', async () => {
  saveAncestryData('8 Nov 1878');
  await writeFile(sourcePhoto, 'local photo');
  const previousPhoto = join(PHOTOS_DIR, 'person-ancestry.jpg');
  await writeFile(previousPhoto, 'old photo');
  expect((await compare()).photo).toMatchObject({ fsHasPhoto: true, photoDiffers: true });

  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'createPage').mockResolvedValue(mockFactsPage());
  vi.spyOn(ancestryUploadService, 'fillQuickEditField')
    .mockResolvedValueOnce({ success: true })
    .mockResolvedValueOnce({ success: false, error: 'Input unavailable' });
  const uploadPhoto = vi.spyOn(ancestryUploadService, 'uploadPhoto').mockResolvedValue({ success: true });

  const upload = await ancestryUploadService.uploadToAncestry('db', 'person', ['birthPlace', 'deathPlace', 'photo']);
  expect(upload).toEqual({
    success: false,
    uploaded: ['birthPlace', 'photo'],
    errors: [{ field: 'deathPlace', error: 'Input unavailable' }],
  });
  expect(uploadPhoto).toHaveBeenCalledWith(expect.anything(), '12', '34', sourcePhoto);
  expect(getCachedProviderData('ancestry', '34')).toMatchObject({
    scrapedAt,
    scrapedData: {
      birth: { date: '8 Nov 1878', place: 'New Birth Place' },
      death: { date: ' about  1950 ', place: 'Old Death Place' },
      alternateNames: ['Previous Name'],
    },
  });
  await expect(readFile(ancestryPhoto, 'utf8')).resolves.toBe('local photo');
  await expect(readFile(previousPhoto)).rejects.toMatchObject({ code: 'ENOENT' });
  const [source, cached] = await Promise.all([lstat(sourcePhoto), lstat(ancestryPhoto)]);
  expect(cached.isFile()).toBe(true);
  expect(cached.ino).not.toBe(source.ino);

  const comparison = await compare();
  expect(comparison.differences.map(field => field.field)).toEqual(['deathPlace']);
  expect(comparison.photo).toMatchObject({ fsHasPhoto: true, photoDiffers: false });

  await writeFile(sourcePhoto, 'newer photo');
  await expect(readFile(ancestryPhoto, 'utf8')).resolves.toBe('local photo');
  expect((await compare()).photo).toMatchObject({ fsHasPhoto: true, photoDiffers: true });
});

it('keeps fields available when Quick Edit rejects the save', async () => {
  saveAncestryData('1878');
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'createPage').mockResolvedValue(mockFactsPage('Enter a valid date'));
  vi.spyOn(ancestryUploadService, 'fillQuickEditField').mockResolvedValue({ success: true });

  const upload = await ancestryUploadService.uploadToAncestry('db', 'person', ['birthDate']);
  expect(upload).toEqual({
    success: false,
    uploaded: [],
    errors: [{ field: '*', error: 'Save failed: Enter a valid date' }],
  });
  expect((await compare()).differences.map(field => field.field)).toContain('birthDate');
});

it('creates a comparison cache for the first successful upload', async () => {
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'createPage').mockResolvedValue(mockFactsPage());
  vi.spyOn(ancestryUploadService, 'fillQuickEditField').mockResolvedValue({ success: true });

  const upload = await ancestryUploadService.uploadToAncestry('db', 'person', ['name']);
  expect(upload).toMatchObject({ success: true, uploaded: ['name'] });
  expect((await compare()).differences.map(field => field.field)).not.toContain('name');
});
