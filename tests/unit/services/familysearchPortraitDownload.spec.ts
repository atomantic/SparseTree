import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { afterEach, expect, it, vi } from 'vitest';
import { browserService } from '../../../server/src/services/browser.service.ts';
import { idMappingService } from '../../../server/src/services/id-mapping.service.ts';
import { providerService } from '../../../server/src/services/provider.service.ts';
import { scraperService } from '../../../server/src/services/scraper.service.ts';

const fixture = vi.hoisted(() => ({ photosDir: '' }));
vi.mock('../../../server/src/utils/paths.ts', async importOriginal => {
  const paths = await importOriginal<typeof import('../../../server/src/utils/paths.ts')>();
  return { ...paths, get PHOTOS_DIR() { return fixture.photosDir; } };
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (fixture.photosDir) await rm(fixture.photosDir, { recursive: true, force: true });
});

it('returns to the requested person after sign-in and saves the portrait under the local ID', async () => {
  fixture.photosDir = await mkdtemp(path.join(tmpdir(), 'sparsetree-fs-portrait-'));
  const externalId = 'ABCD-123';
  const canonicalId = '01J00000000000000000000000';
  const personUrl = `https://www.familysearch.org/tree/person/details/${externalId}`;
  const signInUrl = 'https://ident.familysearch.org/identity/login';
  const portraitUrl = 'https://example.test/portrait.png';
  let currentUrl: string;
  const page = {
    url: () => currentUrl,
    goto: vi.fn().mockImplementationOnce(async () => {
      currentUrl = signInUrl;
    }).mockImplementationOnce(async (url: string) => {
      currentUrl = url;
    }),
    $: vi.fn().mockResolvedValue({ click: vi.fn() }),
    waitForURL: vi.fn(async () => { currentUrl = 'https://www.familysearch.org/tree/pedigree'; }),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    waitForTimeout: vi.fn(),
    evaluate: vi.fn().mockResolvedValueOnce({ isDeleted: false }).mockResolvedValueOnce(portraitUrl),
    close: vi.fn().mockResolvedValue(undefined),
  };
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'createPage').mockResolvedValue(page as unknown as Page);
  vi.spyOn(idMappingService, 'resolveId').mockResolvedValue(canonicalId);
  vi.spyOn(idMappingService, 'getExternalId').mockResolvedValue(externalId);
  vi.spyOn(providerService, 'getAutoLoginError').mockReturnValue(undefined);
  const image = new Uint8Array([137, 80, 78, 71]);
  const fetchPortrait = vi.fn(async () => new Response(image, { headers: { 'Content-Type': 'image/png' } }));
  vi.stubGlobal('fetch', fetchPortrait);

  const photoPath = path.join(fixture.photosDir, `${canonicalId}-familysearch.png`);
  await expect(scraperService.scrapePerson(canonicalId)).resolves.toEqual({ photoPath });
  expect(page.goto.mock.calls.map(([url]) => url)).toEqual([personUrl, personUrl]);
  expect(fetchPortrait).toHaveBeenCalledWith(new URL(portraitUrl), expect.any(Object));
  expect(await readFile(photoPath)).toEqual(Buffer.from(image));
  expect(page.close).toHaveBeenCalledOnce();
});
