import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonFamily } from '@fsf/shared';
import { api, type LocalOverride } from '../../services/api';
import { deathsApi } from '../../services/deaths-api';
import { PersonDetail } from './PersonDetail';

const toastError = vi.hoisted(() => vi.fn());

vi.mock('../../services/api', () => ({
  api: {
    getPersonFamily: vi.fn(),
    getDatabase: vi.fn(),
    getIdentities: vi.fn(),
    getAugmentation: vi.fn(),
    getPersonOverrides: vi.fn(),
    getPersonClaims: vi.fn(),
    setPersonOverride: vi.fn(),
  },
}));
vi.mock('../../services/deaths-api', () => ({ deathsApi: { get: vi.fn(), set: vi.fn() } }));
vi.mock('../../lib/toast', () => ({ default: { error: toastError, success: vi.fn() } }));
vi.mock('../../context/SidebarContext', () => ({
  useSidebar: () => ({ refreshDatabases: vi.fn(), expandDatabase: vi.fn() }),
}));
vi.mock('../favorites/FavoriteButton', () => ({ FavoriteButton: () => null }));
vi.mock('./PersonAuditIssues', () => ({ PersonAuditIssues: () => null }));
vi.mock('./ProviderDataTable', () => ({ ProviderDataTable: () => null }));
vi.mock('./LinkPlatformDialog', () => ({ LinkPlatformDialog: () => null }));
vi.mock('./RelationshipModal', () => ({ RelationshipModal: () => null }));

const family: PersonFamily = {
  person: {
    id: 'person', name: 'Test Person', living: false, lifespan: '1900-1980',
    birth: { date: '1900', place: 'Leeds' }, death: { date: '1980' },
    parents: [], children: [],
  },
  relatives: {},
  photos: { primary: false, familysearch: false, wiki: false, ancestry: false, wikitree: false, linkedin: false },
};
const database = { id: 'tree', filename: 'synthetic.json', rootId: 'person', personCount: 1 };

function renderPerson() {
  return render(
    <MemoryRouter initialEntries={['/person/tree/person']}>
      <Routes>
        <Route path="/person/:dbId/:personId" element={<PersonDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

function saveField(label: string, value: string) {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${label}` }));
  const input = screen.getByRole('textbox', { name: new RegExp(`^${label}$`, 'i') });
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: `Save ${label}` }));
}

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.mocked(api.getPersonFamily).mockResolvedValue(family);
  vi.mocked(api.getDatabase).mockResolvedValue(database);
  vi.mocked(api.getIdentities).mockResolvedValue({ canonicalId: 'person', identities: [] });
  vi.mocked(api.getAugmentation).mockRejectedValue(new Error('No augmentation'));
  vi.mocked(api.getPersonOverrides).mockResolvedValue({ personOverrides: [], eventOverrides: [], claimOverrides: [] });
  vi.mocked(api.getPersonClaims).mockResolvedValue([]);
  vi.mocked(api.setPersonOverride).mockResolvedValue({} as LocalOverride);
  vi.mocked(deathsApi.get).mockResolvedValue({
    cause: null, circumstance: null, causeIsLocal: false, circumstanceIsLocal: false,
    isUnusualManual: false, isUnusualAuto: false, matchedKeywords: [],
  } as unknown as Awaited<ReturnType<typeof deathsApi.get>>);
});

afterEach(cleanup);

it('places the cause of death outside the vital-events row and reports a failed toggle', async () => {
  vi.mocked(deathsApi.set).mockRejectedValue(new Error('Toggle unavailable'));
  renderPerson();

  const toggle = await screen.findByRole('button', { name: 'Mark unusual' });
  const row = screen.getByText('Birth:').parentElement!.parentElement!;
  expect(row.contains(toggle)).toBe(false);
  fireEvent.click(toggle);

  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Toggle unavailable'));
  expect((toggle as HTMLButtonElement).disabled).toBe(false);
});

it('saves an edited birth place and reloads', async () => {
  renderPerson();
  await screen.findByText('Leeds');
  saveField('birth place', 'York');

  await waitFor(() => expect(api.setPersonOverride).toHaveBeenCalledWith('tree', 'person', {
    entityType: 'vital_event', fieldName: 'birth_place', value: 'York', originalValue: 'Leeds',
  }));
  await waitFor(() => expect(api.getPersonFamily).toHaveBeenCalledTimes(2));
});

it.each([
  ['birth place', 'birth_place', 'Leeds', 'York', 'Hull'],
  ['birth date', 'birth_date', '1900', '1901', '1902'],
])('keeps the first original value when an edited %s is edited again', async (label, fieldName, original, edited, next) => {
  vi.mocked(api.getPersonFamily).mockResolvedValue({
    ...family, person: { ...family.person, birth: { date: '1900', place: 'Leeds', [label.split(' ')[1]]: edited } },
  });
  vi.mocked(api.getPersonOverrides).mockResolvedValue({
    personOverrides: [], claimOverrides: [],
    eventOverrides: [{
      overrideId: 'o', entityType: 'vital_event', entityId: 'e', fieldName, originalValue: original, overrideValue: edited,
      createdAt: '2026-01-01', updatedAt: '2026-01-01',
    }],
  });
  renderPerson();
  await screen.findByRole('button', { name: `Revert ${label} to original` });
  saveField(label, next);

  await waitFor(() => expect(api.setPersonOverride).toHaveBeenCalledWith('tree', 'person', {
    entityType: 'vital_event', fieldName, value: next, originalValue: original,
  }));
});

it('does not ask for a death place while the person is living', async () => {
  vi.mocked(api.getPersonFamily).mockResolvedValue({
    ...family, person: { ...family.person, living: true, lifespan: '1900-', death: undefined },
  });
  renderPerson();

  await screen.findByRole('button', { name: 'Edit birth place' });
  expect(screen.queryByRole('button', { name: 'Edit death place' })).toBeNull();
});

it('offers to add a missing place without saving an empty one', async () => {
  renderPerson();
  await screen.findByText('Add place');
  fireEvent.click(screen.getByRole('button', { name: 'Edit death place' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save death place' }));

  expect(api.setPersonOverride).not.toHaveBeenCalled();
});

it('updates the header lifespan after saving a vital date', async () => {
  vi.mocked(api.getPersonFamily)
    .mockResolvedValueOnce(family)
    .mockResolvedValue({ ...family, person: { ...family.person, lifespan: '1901-1980' } });
  renderPerson();
  await screen.findByText('1900-1980');
  saveField('birth date', '1901');

  expect(await screen.findByText('1901-1980')).toBeTruthy();
});

it.each(['birth date', 'name'])('closes the %s editor without a save error when only the refresh fails', async label => {
  vi.mocked(api.getPersonFamily).mockResolvedValueOnce(family).mockRejectedValue(new Error('Offline'));
  renderPerson();
  await screen.findByText('1900-1980');
  saveField(label, '1901');

  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  expect(toastError.mock.calls).toEqual([['Failed to refresh the person']]);
  expect(screen.getByText('1900-1980')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([
  ['person family', () => vi.mocked(api.getPersonFamily)],
  ['database metadata', () => vi.mocked(api.getDatabase)],
])('recovers on Retry when the %s request failed', async (_source, request) => {
  request()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockRejectedValueOnce(new Error('Still unavailable'));
  renderPerson();

  expect((await screen.findByRole('alert')).textContent).toContain('Unavailable');
  expect(screen.getByRole('link', { name: 'Back to Dashboard' }).getAttribute('href')).toBe('/');

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.getByText('Loading person...')).toBeTruthy();
  expect((await screen.findByRole('alert')).textContent).toContain('Still unavailable');

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Test Person')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
