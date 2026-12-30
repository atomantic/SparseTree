import { mock } from 'node:test';
import { expect, test } from '@playwright/test';
import { postgresService } from '../../server/src/db/postgres.service.ts';
import { browserService } from '../../server/src/services/browser.service.ts';
import { familySearchRefreshService } from '../../server/src/services/familysearch-refresh.service.ts';
import { familySearchUploadService } from '../../server/src/services/familysearch-upload.service.ts';
import { idMappingService } from '../../server/src/services/id-mapping.service.ts';
import { providerService } from '../../server/src/services/provider.service.ts';
import { scraperService } from '../../server/src/services/scraper.service.ts';

const origin = 'https://www.familysearch.org';
const detailsUrl = (id: string) => `${origin}/tree/person/details/${id}`;
const vitalsUrl = (id: string) => `${origin}/tree/person/vitals/${id}`;
const userUrl = detailsUrl('TEST-READING');
const firstId = 'TEST-FIRST';
const secondId = 'TEST-SECOND';
const mergeId = 'TEST-MERGED';
const loginId = 'TEST-SIGNED-OUT';
const failureId = 'TEST-FAILED';
const newBirthDate = '1 January 1900';
const profile = { name: 'Synthetic Person', alternateNames: [] };
const upload = (id: string) => familySearchUploadService.uploadToFamilySearch('test-tree', id, ['birthDate']);

const isolationTest = test.extend<{
  pausePage: (url: string) => { started: Promise<void>; resume: () => void };
  savedBirthDates: Map<string, string>;
}>({
  pausePage: async ({ context, page }, use) => {
    let pausedUrl: string | undefined;
    const started = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    const stubWait = (target: typeof page) => mock.method(target, 'waitForTimeout', async () => {
      if (target.url() === pausedUrl) {
        pausedUrl = undefined;
        started.resolve();
        await resumed.promise;
      }
    });

    stubWait(page);
    const newPage = context.newPage.bind(context);
    mock.method(context, 'newPage', async () => {
      const ownedPage = await newPage();
      stubWait(ownedPage);
      return ownedPage;
    });

    try {
      await use(url => {
        pausedUrl = url;
        return { started: started.promise, resume: resumed.resolve };
      });
    } finally {
      resumed.resolve();
    }
  },
  savedBirthDates: async ({ context }, use) => {
    const saved = new Map<string, string>();
    await context.setOffline(true);
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      const id = url.pathname.split('/').at(-1)!;
      if (id === failureId) return route.abort();
      if (id === loginId) {
        return route.fulfill({
          contentType: 'text/html',
          body: '<script>history.replaceState(null, "", "/tree/person/vitals/signin")</script>Sign in',
        });
      }
      if (id === mergeId) {
        return route.fulfill({ contentType: 'text/html', body: `
          <h2>Deleted Person</h2>
          <p>Surviving person: <a href="${detailsUrl(secondId)}">${secondId}</a></p>
        ` });
      }
      if (url.pathname === '/save-birth-date') {
        const { date, personId } = route.request().postDataJSON();
        saved.set(personId, date);
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ contentType: 'text/html', body: `
        <h1>${id}</h1>
        <div data-testid="expandable-section-Vitals-content">
          <button aria-label="Edit Birth" onclick="document.querySelector('[role=dialog]').hidden = false">Edit</button>
          <div role="dialog" hidden>
            <input name="date">
            <button onclick="fetch('/save-birth-date', { method: 'POST', keepalive: true, body: JSON.stringify({
              personId: '${id}', date: document.querySelector('input').value
            }) })">Save</button>
          </div>
        </div>
      ` });
    });
    await use(saved);
  },
});

isolationTest.beforeEach(async ({ context, page, savedBirthDates }) => {
  savedBirthDates.clear();
  await page.goto(userUrl);
  mock.method(browserService, 'isConnected', () => true);
  mock.method(browserService, 'getOrCreateContext', async () => context);
  mock.method(browserService, 'findFamilySearchPage', async () => page);
  mock.method(providerService, 'getAutoLoginError', () => undefined);
  mock.method(idMappingService, 'resolveId', async (id: string) => id);
  mock.method(idMappingService, 'getExternalId', async (id: string) => id);
  mock.method(postgresService, 'transaction', async callback => callback({ run: async () => null }));
  mock.method(idMappingService, 'getCanonicalId', async () => null);
  mock.method(idMappingService, 'registerExternalId', async () => true);
  mock.method(familySearchUploadService, 'compareForUpload', async () => ({
    differences: [{ field: 'birthDate', label: 'Birth Date', localValue: newBirthDate, fsValue: null, canUpload: true }],
    photo: { localPhotoUrl: null, localPhotoPath: null, fsHasPhoto: false, photoDiffers: false },
    fsData: profile,
    localData: profile,
  }));
  mock.method(familySearchRefreshService, 'refreshPerson', async () => ({ success: true }));
});

isolationTest.afterEach(async ({ context, page }) => {
  mock.restoreAll();
  expect(context.pages()).toEqual([page]);
  expect(page.url()).toBe(userUrl);
});

isolationTest('keeps FamilySearch pages separate across overlapping downloads', async ({ context, page, pausePage }) => {
  const requests: string[] = [];
  context.on('request', request => requests.push(request.url()));
  const paused = pausePage(detailsUrl(firstId));
  const first = scraperService.scrapePerson(firstId);
  try {
    await expect(Promise.race([paused.started.then(() => true), first.then(() => false)])).resolves.toBe(true);
    await expect(scraperService.scrapePerson(secondId)).resolves.toEqual({});
    expect(context.pages().filter(tab => tab !== page).map(tab => tab.url())).toEqual([detailsUrl(firstId)]);
  } finally {
    paused.resume();
  }
  await expect(first).resolves.toEqual({});
  expect(requests).toEqual([detailsUrl(firstId), detailsUrl(secondId)]);
  expect(idMappingService.registerExternalId.mock.callCount()).toBe(0);
});

isolationTest('saves a birth date to the upload target when a download overlaps', async ({ pausePage, savedBirthDates }) => {
  const paused = pausePage(vitalsUrl(firstId));
  const first = upload(firstId);
  try {
    await expect(Promise.race([paused.started.then(() => true), first.then(() => false)])).resolves.toBe(true);
    await expect(scraperService.scrapePerson(secondId)).resolves.toEqual({});
  } finally {
    paused.resume();
  }
  await expect(first).resolves.toMatchObject({ success: true, uploaded: ['birthDate'] });
  await expect.poll(() => [...savedBirthDates]).toEqual([[firstId, newBirthDate]]);
});

isolationTest('follows a genuine FamilySearch merge and registers the surviving ID', async ({ context }) => {
  const survivorRequest = context.waitForEvent('request', request => request.url() === detailsUrl(secondId));
  await expect(scraperService.scrapePerson(mergeId)).resolves.toEqual({});
  await survivorRequest;
  expect(idMappingService.registerExternalId.mock.calls.map(call => call.arguments.slice(0, 3))).toEqual([
    [mergeId, 'familysearch', secondId],
    [mergeId, 'familysearch', mergeId],
  ]);
});

isolationTest('closes download and upload tabs when navigation fails', async () => {
  await expect(scraperService.scrapePerson(failureId)).rejects.toThrow();
  await expect(upload(failureId)).rejects.toThrow();
});

isolationTest('closes signed-out tabs and directs the user to the Genealogy Providers page', async () => {
  await expect(scraperService.scrapePerson(loginId)).rejects.toThrow('Log in on the Genealogy Providers page.');
  await expect(upload(loginId)).resolves.toMatchObject({
    success: false,
    errors: [{ field: '*', error: 'Not logged in to FamilySearch. Log in on the Genealogy Providers page.' }],
  });
});
