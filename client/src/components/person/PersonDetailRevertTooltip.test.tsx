import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonFamily } from '@fsf/shared';
import { api, type LocalOverride } from '../../services/api';
import { PersonDetail } from './PersonDetail';

vi.mock('../../services/api', () => ({
  api: {
    getPersonFamily: vi.fn(),
    getDatabase: vi.fn(),
    getIdentities: vi.fn(),
    getAugmentation: vi.fn(),
    getPersonOverrides: vi.fn(),
    getPersonClaims: vi.fn(),
  },
}));
vi.mock('../../context/SidebarContext', () => ({
  useSidebar: () => ({ refreshDatabases: vi.fn(), expandDatabase: vi.fn() }),
}));
vi.mock('../favorites/FavoriteButton', () => ({ FavoriteButton: () => null }));
vi.mock('./CauseOfDeathSection', () => ({ CauseOfDeathSection: () => null }));
vi.mock('./PersonAuditIssues', () => ({ PersonAuditIssues: () => null }));
vi.mock('./ProviderDataTable', () => ({ ProviderDataTable: () => null }));
vi.mock('./LinkPlatformDialog', () => ({ LinkPlatformDialog: () => null }));
vi.mock('./RelationshipModal', () => ({ RelationshipModal: () => null }));

// The family endpoint includes the already-applied edits after a reload.
const family: PersonFamily = {
  person: {
    id: 'person', name: 'Edited name', living: false, lifespan: '1900-1980',
    birth: { date: '4 Mar 1900' }, death: { date: '2 Apr 1980' },
    bio: 'Edited biography', parents: [], children: [],
  },
  relatives: {},
  photos: { primary: false, familysearch: false, wiki: false, ancestry: false, wikitree: false, linkedin: false },
};

function override(entityType: string, fieldName: string, originalValue: string | null, overrideValue: string): LocalOverride {
  return {
    overrideId: fieldName, entityId: 'person', entityType, fieldName, originalValue, overrideValue,
    createdAt: '2026-01-01', updatedAt: '2026-01-01',
  };
}

function renderPerson() {
  return render(
    <MemoryRouter initialEntries={['/person/tree/person']}>
      <Routes>
        <Route path="/person/:dbId/:personId" element={<PersonDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.getPersonFamily).mockResolvedValue(family);
  vi.mocked(api.getDatabase).mockResolvedValue({
    id: 'tree', filename: 'synthetic.json', rootId: 'person', personCount: 1,
  });
  vi.mocked(api.getIdentities).mockResolvedValue({ canonicalId: 'person', identities: [] });
  vi.mocked(api.getAugmentation).mockRejectedValue(new Error('No augmentation'));
  vi.mocked(api.getPersonClaims).mockResolvedValue([]);
});

afterEach(cleanup);

it.each(['Original biography', null])('shows stored originals after loading (biography original: %s)', async (originalBio) => {
  vi.mocked(api.getPersonOverrides).mockResolvedValue({
    personOverrides: [
      override('person', 'display_name', 'Original name', 'Edited name'),
      override('person', 'bio', originalBio, 'Edited biography'),
    ],
    eventOverrides: [
      override('vital_event', 'birth_date', '3 Mar 1900', '4 Mar 1900'),
      override('vital_event', 'death_date', '1 Apr 1980', '2 Apr 1980'),
    ],
    claimOverrides: [],
  });

  renderPerson();
  await waitFor(() => {
    expect(['name', 'birth date', 'death date', 'biography'].map(label => screen.getByRole('button', { name: `Revert ${label} to original` }).title)).toEqual([
      'Revert name to original: Original name',
      'Revert birth date to original: 3 Mar 1900',
      'Revert death date to original: 1 Apr 1980',
      `Revert biography to original: ${originalBio ?? 'empty'}`,
    ]);
  });
  for (const value of ['Edited name', '4 Mar 1900', '2 Apr 1980', 'Edited biography']) {
    expect(screen.getByText(value)).toBeTruthy();
  }
});

it('does not offer revert when no override is stored', async () => {
  vi.mocked(api.getPersonOverrides).mockResolvedValue({
    personOverrides: [], eventOverrides: [], claimOverrides: [],
  });

  renderPerson();
  await screen.findByText('Edited name');
  expect(screen.queryAllByRole('button', { name: /^Revert .* to original$/ })).toHaveLength(0);
});
