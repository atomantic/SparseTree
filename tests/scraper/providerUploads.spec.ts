import { expect, test, type Page } from '@playwright/test';
import { ancestryUploadService } from '../../server/src/services/ancestry-upload.service.ts';
import { familySearchUploadService } from '../../server/src/services/familysearch-upload.service.ts';

const vitalsUrl = 'https://www.familysearch.org/tree/person/vitals/TEST-461';
const factsUrl = 'https://ancestry.test/family-tree/person/tree/123/person/456/facts';

type MissingControl = 'Edit' | 'Save';

test.use({ serviceWorkers: 'block' });

async function servePage(page: Page, url: string, body: string) {
  await page.context().route('**/*', route =>
    route.request().resourceType() === 'document' && route.request().url() === url
      ? route.fulfill({ contentType: 'text/html', body })
      : route.abort(),
  );
  // The fixture opens forms and records saves synchronously.
  page.waitForTimeout = async () => {};
}

function familySearchNamePage(missing?: MissingControl) {
  return `
    ${missing === 'Edit' ? '' : '<button data-testid="edit-name-button" onclick="editor.showModal()">Edit</button>'}
    <dialog id="editor" role="dialog">
      <input name="name" value="Original Name">
      ${missing === 'Save' ? '' : `
        <button onclick="saved.textContent = editor.querySelector('input').value; editor.close()">Save</button>
      `}
    </dialog>
    <output id="saved"></output>
  `;
}

function familySearchVitalsPage(missing?: MissingControl, suggestions: string[] = []) {
  return `
    ${missing === 'Edit' ? '' : `
      <button aria-label="Edit Birth" onclick="openEditor('birth')">Edit Birth</button>
      <button aria-label="Add Death" onclick="openEditor('death')">Add Death</button>
    `}
    <dialog id="editor" role="dialog">
      <input name="date">
      <input name="place">
      <div id="suggestions" role="listbox" hidden>
        ${suggestions.map((label, index) =>
          `<button role="option" data-testid="suggestion-${index}">${label}</button>`
        ).join('')}
      </div>
      ${missing === 'Save' ? '' : '<button onclick="recordSave()">Save</button>'}
    </dialog>
    <output id="saved"></output>
    <script>
      const form = document.querySelector('#editor');
      const placeInput = form.querySelector('[name=place]');
      const suggestions = document.querySelector('#suggestions');
      placeInput.addEventListener('input', () => {
        suggestions.hidden = !suggestions.childElementCount;
      });
      suggestions.addEventListener('click', event => {
        placeInput.value = event.target.textContent;
        suggestions.hidden = true;
      });
      function openEditor(event) {
        form.dataset.event = event;
        form.querySelector('[name=date]').value = event === 'birth' ? '10 May 1880' : '12 Mar 1950';
        form.querySelector('[name=place]').value = event === 'birth' ? 'Bath' : 'York';
        form.showModal();
      }
      function recordSave() {
        document.querySelector('#saved').textContent = JSON.stringify({
          event: form.dataset.event,
          date: form.querySelector('[name=date]').value,
          place: form.querySelector('[name=place]').value,
        });
        form.close();
      }
    </script>
  `;
}

function ancestryFactsPage(missing?: MissingControl) {
  return `
    ${missing === 'Edit' ? '' : '<button id="editToolsButton" onclick="quickEdit.hidden = false">Edit</button>'}
    <button id="quickEdit" hidden onclick="addPerson.hidden = false">Quick edit</button>
    <form id="addPerson" hidden onsubmit="event.preventDefault();
      saved.textContent = JSON.stringify(Object.fromEntries(new FormData(this))); this.hidden = true">
      <input id="fname" name="givenName" value="Original">
      <input id="lname" name="surname" value="Person">
      <input id="bdate" name="birthDate" value="10 May 1880">
      <input id="bplace" name="birthPlace" value="Bath">
      <input id="ddate" name="deathDate" value="12 Mar 1950">
      <input id="dplace" name="deathPlace" value="York">
      ${missing === 'Save' ? '' : '<button type="submit" id="saveAddNew">Save</button>'}
    </form>
    <output id="saved"></output>
  `;
}

test('FamilySearch submits the requested name', async ({ page }) => {
  await servePage(page, vitalsUrl, familySearchNamePage());

  const result = await familySearchUploadService.uploadName(page, 'TEST-461', 'Ada Person');

  expect(result).toEqual({ success: true });
  await expect(page.locator('output')).toHaveText('Ada Person');
});

const vitalCases = [
  { field: 'birthDate', value: '15 Jun 1881', expected: { event: 'birth', date: '15 Jun 1881', place: 'Bath' } },
  { field: 'birthPlace', value: 'Leeds', expected: { event: 'birth', date: '10 May 1880', place: 'Leeds' } },
  { field: 'deathDate', value: '16 Jul 1951', expected: { event: 'death', date: '16 Jul 1951', place: 'York' } },
  { field: 'deathPlace', value: 'Oxford', expected: { event: 'death', date: '12 Mar 1950', place: 'Oxford' } },
];

for (const { field, value, expected } of vitalCases) {
  test(`FamilySearch submits ${field} on the matching event`, async ({ page }) => {
    await servePage(page, vitalsUrl, familySearchVitalsPage());

    const result = await familySearchUploadService.uploadVitalEvent(page, 'TEST-461', field, value);

    expect(result).toEqual({ success: true });
    await expect(page.locator('output')).toHaveText(JSON.stringify(expected));
  });
}

test('FamilySearch saves the first matching place suggestion', async ({ page }) => {
  await servePage(page, vitalsUrl, familySearchVitalsPage(undefined, [
    'Springfield, Massachusetts, United States',
    'Springfield, Sangamon, Illinois, United States',
    'Springfield, Illinois, United States',
  ]));

  const result = await familySearchUploadService.uploadVitalEvent(page, 'TEST-461', 'birthPlace', 'Springfield, illinois.');

  expect(result).toEqual({ success: true });
  await expect(page.locator('output')).toHaveText(JSON.stringify({
    event: 'birth', date: '10 May 1880', place: 'Springfield, Sangamon, Illinois, United States',
  }));
});

test('FamilySearch reports a place mismatch without saving', async ({ page }) => {
  await servePage(page, vitalsUrl, familySearchVitalsPage(undefined, [
    'Springfield, Massachusetts, United States',
    'Springfield, West Virginia, United States',
  ]));

  const result = await familySearchUploadService.uploadVitalEvent(page, 'TEST-461', 'deathPlace', 'Springfield, Virginia');

  expect(result).toEqual({
    success: false,
    error: 'FamilySearch has no matching place for "Springfield, Virginia". Choose the place on FamilySearch.',
  });
  await expect(page.locator('output')).toBeEmpty();
  await expect(page.getByRole('dialog').locator('[name="place"]')).toHaveValue('Springfield, Virginia');
});

test('Ancestry submits the name, birth and death dates and places', async ({ page }) => {
  await servePage(page, factsUrl, ancestryFactsPage());
  await page.goto(factsUrl);
  const vitalData = {
    birthDate: '15 Jun 1881', birthPlace: 'Leeds', deathDate: '16 Jul 1951', deathPlace: 'Oxford',
  };
  const fields = ['name', ...Object.keys(vitalData)];

  const result = await ancestryUploadService.uploadVitalInfo(page, '123', '456', fields, {
    name: 'Ada Person', ...vitalData,
  });

  expect(result).toEqual({ success: true, uploaded: fields, errors: [] });
  await expect(page.locator('output')).toHaveText(JSON.stringify({
    givenName: 'Ada', surname: 'Person', ...vitalData,
  }));
});

for (const missing of ['Edit', 'Save'] as const) {
  test(`FamilySearch name upload reports missing ${missing}`, async ({ page }) => {
    await servePage(page, vitalsUrl, familySearchNamePage(missing));

    const result = await familySearchUploadService.uploadName(page, 'TEST-461', 'Ada Person');

    expect(result).toEqual({ success: false, error: expect.stringMatching(new RegExp(`${missing} button`, 'i')) });
    await expect(page.locator('output')).toBeEmpty();
  });

  test(`FamilySearch vital upload reports missing ${missing}`, async ({ page }) => {
    await servePage(page, vitalsUrl, familySearchVitalsPage(missing));

    const result = await familySearchUploadService.uploadVitalEvent(page, 'TEST-461', 'birthDate', '15 Jun 1881');

    expect(result).toEqual({
      success: false,
      error: missing === 'Edit'
        ? 'Could not find Birth edit or add button. The Vitals section may have a different layout.'
        : 'Could not find Save button in the edit dialog',
    });
    await expect(page.locator('output')).toBeEmpty();
  });

  test(`Ancestry upload reports missing ${missing}`, async ({ page }) => {
    await servePage(page, factsUrl, ancestryFactsPage(missing));
    await page.goto(factsUrl);

    const result = await ancestryUploadService.uploadVitalInfo(page, '123', '456', ['birthDate'], {
      birthDate: '15 Jun 1881',
    });

    expect(result).toEqual({
      success: false,
      uploaded: [],
      errors: [{ field: '*', error: expect.stringContaining(`${missing} button`) }],
    });
    await expect(page.locator('output')).toBeEmpty();
  });
}
