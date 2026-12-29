import { expect, test } from '@playwright/test';
import { ancestryUploadService } from '../../server/src/services/ancestry-upload.service.js';

const cases = [
  { name: 'Ludwig van Beethoven', currentSurname: 'van Beethoven', expected: ['Ludwig', 'van Beethoven'] },
  { name: 'Mary Ann Smith', currentSurname: 'Smith', expected: ['Mary Ann', 'Smith'] },
  { name: 'Mary Jones', currentSurname: 'Smith', expected: ['Mary', 'Jones'] },
  { name: 'John Smith Jr.', currentSurname: 'Smith' },
  { name: 'John Smith III', currentSurname: 'Smith' },
  { name: 'John Jr.', currentSurname: 'Smith' },
  { name: 'Mary Ann Goldsmith', currentSurname: 'Smith' },
  { name: 'van Beethoven', currentSurname: 'van Beethoven' },
];

for (const { name, currentSurname, expected } of cases) {
  test(`Ancestry name upload for ${name} with surname ${currentSurname}`, async ({ page }) => {
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
      <button id="editToolsButton" onclick="document.querySelector('#quickEdit').hidden = false">Edit</button>
      <button id="quickEdit" hidden onclick="document.querySelector('#addPerson').hidden = false">Quick edit</button>
      <div id="addPerson" hidden>
        <input id="fname" value="Original">
        <input id="lname" value="${currentSurname}">
        <button id="saveAddNew" onclick="document.querySelector('output').textContent =
          JSON.stringify([document.querySelector('#fname').value, document.querySelector('#lname').value])">Save</button>
        <output></output>
      </div>
    ` }));
    await page.goto('https://ancestry.test/person/test-person/facts');
    page.waitForTimeout = async () => {};

    const result = await ancestryUploadService.uploadVitalInfo(page, 'test-tree', 'test-person', ['name'], { name });

    if (expected) {
      expect(result).toEqual({ success: true, uploaded: ['name'], errors: [] });
      await expect(page.locator('output')).toHaveText(JSON.stringify(expected));
    } else {
      expect(result).toEqual({
        success: false,
        uploaded: [],
        errors: [{ field: 'name', error: 'Cannot tell which part is the last name. Change the name on Ancestry.' }],
      });
      await expect(page.locator('#fname')).toHaveValue('Original');
      await expect(page.locator('#lname')).toHaveValue(currentSurname);
      await expect(page.locator('output')).toBeEmpty();
    }
  });
}
