import { expect, test } from '@playwright/test';
import type { FieldDifference, PhotoComparison } from '../../../client/src/services/api';

const dbId = 'upload-test';
const personId = 'TEST-001';
const syncPath = `/api/sync/${dbId}/${personId}`;

const differences: FieldDifference[] = [
  { field: 'birthDate', label: 'Birth Date', localValue: '1901', fsValue: '1902', canUpload: true },
  { field: 'birthPlace', label: 'Birth Place', localValue: 'Boston', fsValue: 'Cambridge', canUpload: true },
  { field: 'fatherName', label: 'Father', localValue: null, fsValue: 'Robert Sample', canUpload: false },
];

const photo: PhotoComparison = {
  localPhotoUrl: '/test-photo',
  localPhotoPath: 'test-photo.png',
  fsHasPhoto: false,
  photoDiffers: true,
};

for (const { provider, triggerTitle, comparisonPath, photoSelected } of [
  { provider: 'Ancestry', triggerTitle: 'Upload photo to Ancestry', comparisonPath: 'compare-for-ancestry-upload', photoSelected: true },
  { provider: 'FamilySearch', triggerTitle: 'Upload to FamilySearch', comparisonPath: 'compare-for-upload', photoSelected: false },
]) {
  test(`chooses which fields to upload to ${provider} with the keyboard`, async ({ page }) => {
    const database = { id: dbId, rootId: personId, name: 'Test Family' };
    const fixtureData = new Map<string, unknown>([
      ['/api/databases', [database]],
      [`/api/databases/${dbId}`, database],
      [`/api/persons/${dbId}/${personId}/family`, {
        person: { id: personId, name: 'Alex Sample', externalId: personId, lifespan: '1901–1980', parents: [], spouses: [], children: [] },
        relatives: {},
        photos: {},
      }],
      [`/api/deaths/${personId}`, null],
      [`/api/augment/${personId}`, {
        platforms: [{ platform: 'ancestry', url: 'https://www.ancestry.com/family-tree/person/tree/1/person/1/facts' }],
      }],
      [`${syncPath}/${comparisonPath}`, { differences, photo }],
    ]);
    // Intercept every API call so the browser never reaches a live genealogy backend.
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (!fixtureData.has(path)) {
        return route.fulfill({ status: 404, json: { success: false, error: 'Test fixture has no data' } });
      }
      return route.fulfill({ json: { success: true, data: fixtureData.get(path) } });
    });

    const uploadPath = `${syncPath}/upload-to-${provider.toLowerCase()}`;
    let finishUpload!: () => void;
    const uploadPending = new Promise<void>(resolve => { finishUpload = resolve; });
    await page.route(`**${uploadPath}`, async route => {
      await uploadPending;
      await route.fulfill({
        json: {
          success: true,
          data: { success: false, uploaded: [], errors: [{ field: 'birthPlace', error: 'Provider rejected the place' }] },
        },
      });
    });

    await page.goto(`/person/${dbId}/${personId}`);
    const trigger = page.getByTitle(triggerTitle, { exact: true }).filter({ visible: true });
    const dialog = page.getByRole('dialog', { name: `Upload to ${provider}` });
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    const initialUpload = dialog.getByRole('button', { name: `Upload (${photoSelected ? 3 : 2})`, exact: true });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(close).toBeFocused();
    await initialUpload.focus();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(initialUpload).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    const birthDate = dialog.getByRole('checkbox', { name: `Birth Date Local: 1901 ${provider}: 1902` });
    await expect(dialog.getByRole('checkbox', { name: `Birth Place Local: Boston ${provider}: Cambridge` })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: new RegExp(`Father.*Local: \\(empty\\).* ${provider}: Robert Sample`) })).toBeDisabled();
    await expect(birthDate).toBeChecked();
    await birthDate.press('Space');
    await expect(birthDate).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: `Upload (${photoSelected ? 2 : 1})`, exact: true })).toBeEnabled();

    const photoCheckbox = dialog.getByRole('checkbox', { name: `Profile Photo, Local photo, ${provider} has no photo` });
    await expect(photoCheckbox).toBeChecked({ checked: photoSelected });
    await photoCheckbox.press('Space');
    await expect(photoCheckbox).toBeChecked({ checked: !photoSelected });
    const upload = dialog.getByRole('button', { name: `Upload (${photoSelected ? 1 : 2})`, exact: true });

    try {
      const requestPromise = page.waitForRequest(request => new URL(request.url()).pathname === uploadPath);
      await upload.press('Enter');
      const request = await requestPromise;
      expect(request.method()).toBe('POST');
      expect(request.postDataJSON()).toEqual({ fields: photoSelected ? ['birthPlace'] : ['birthPlace', 'photo'] });
      await expect(close).toBeDisabled();
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      await page.keyboard.press('Escape');
      await page.mouse.click(1, 1);
      await expect(dialog).toBeVisible();
    } finally {
      finishUpload();
    }

    await expect(dialog.getByRole('alert')).toContainText('Provider rejected the place');
    await expect(upload).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });
}
