import { mkdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, expect, it, vi } from 'vitest';
import { postgresService } from '../../../server/src/db/postgres.service.ts';
import { familySearchRefreshService } from '../../../server/src/services/familysearch-refresh.service.ts';
import { familySearchUploadService } from '../../../server/src/services/familysearch-upload.service.ts';
import { idMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { localOverrideService } from '../../../server/src/services/local-override.service.ts';
import { personService } from '../../../server/src/services/person.service.ts';
import { DATA_DIR, PHOTOS_DIR } from '../../../server/src/utils/paths.ts';

vi.mock(import('../../../server/src/utils/paths.ts'), async importOriginal => {
  const actual = await importOriginal();
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dataDir = await mkdtemp(join(tmpdir(), 'sparsetree-upload-test-'));
  return { ...actual, DATA_DIR: dataDir, PHOTOS_DIR: join(dataDir, 'photos') };
});

afterAll(async () => {
  vi.restoreAllMocks();
  await rm(DATA_DIR, { recursive: true, force: true });
});

it('replaces a dangling cache link and suppresses the uploaded photo in the next comparison', async () => {
  const photoPath = join(PHOTOS_DIR, 'person-ancestry.jpg');
  const cachePath = join(PHOTOS_DIR, 'person-familysearch.jpg');
  await mkdir(PHOTOS_DIR);
  await writeFile(photoPath, 'local photo');
  await symlink('deleted-photo.jpg', cachePath);

  vi.spyOn(idMappingService, 'resolveId').mockResolvedValue('person');
  vi.spyOn(idMappingService, 'getExternalId').mockResolvedValue('ABCD-123');
  vi.spyOn(personService, 'getPerson').mockResolvedValue({
    id: 'person',
    name: 'Test Person',
    living: false,
    parents: [],
    children: [],
    lifespan: '',
  });
  vi.spyOn(localOverrideService, 'getAllOverridesForPerson').mockResolvedValue({
    personOverrides: [], eventOverrides: [],
  });
  vi.spyOn(localOverrideService, 'getClaimsForPerson').mockResolvedValue([]);
  vi.spyOn(postgresService, 'queryOne').mockResolvedValue({ display_name: 'Test Person' });
  vi.spyOn(postgresService, 'queryAll').mockResolvedValue([]);
  vi.spyOn(familySearchRefreshService, 'getParsedCachedData').mockReturnValue(null);

  const fileInput = { setInputFiles: vi.fn().mockResolvedValue(undefined) };
  const button = { click: vi.fn().mockResolvedValue(undefined) };
  const page = {
    goto: vi.fn().mockResolvedValue(undefined),
    url: () => 'https://www.familysearch.org/tree/person/details/ABCD-123',
    waitForURL: vi.fn().mockResolvedValue(undefined),
    waitForSelector: vi.fn().mockResolvedValue(undefined),
    $: vi.fn((selector: string) => {
      if (selector.includes('portraitUploadInput')) return fileInput;
      if (selector.includes('update-portrait-button') || selector.includes('Upload Photo')) return button;
      return null;
    }),
  } as unknown as Page;

  const before = await familySearchUploadService.compareForUpload('db', 'person');
  expect(before.photo.photoDiffers).toBe(true);

  await expect(familySearchUploadService.uploadPhoto(page, 'ABCD-123', photoPath))
    .resolves.toEqual({ success: true, photoSynced: true });
  expect(fileInput.setInputFiles).toHaveBeenCalledWith(photoPath);
  expect(await readlink(cachePath)).toBe('person-ancestry.jpg');

  const comparison = await familySearchUploadService.compareForUpload('db', 'person');
  expect(comparison.photo).toMatchObject({ localPhotoPath: photoPath, fsHasPhoto: true, photoDiffers: false });
});
