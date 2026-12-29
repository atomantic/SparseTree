import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { addPersonClaim, deletePersonClaim, getPersonClaims, toastError } = vi.hoisted(() => ({
  addPersonClaim: vi.fn(),
  deletePersonClaim: vi.fn(),
  getPersonClaims: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../../services/api', () => ({
  api: {
    getIdentities: vi.fn().mockResolvedValue({ canonicalId: 'person-1', identities: [] }),
    getPersonOverrides: vi.fn().mockResolvedValue({ personOverrides: [], vitalEventOverrides: [] }),
    getPersonClaims,
    getDatabase: vi.fn().mockResolvedValue({ rootId: 'person-1', name: 'Test' }),
    getAugmentation: vi.fn().mockResolvedValue(null),
    addPersonClaim,
    deletePersonClaim,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { error: toastError, success: vi.fn() } }));
vi.mock('../../context/SidebarContext', () => ({ useSidebar: () => ({ refreshDatabases: vi.fn(), expandDatabase: vi.fn() }) }));
vi.mock('../../hooks/usePageTitle', () => ({ usePageTitle: vi.fn() }));
vi.mock('../favorites/FavoriteButton', () => ({ FavoriteButton: () => null }));
vi.mock('./ProviderDataTable', () => ({ ProviderDataTable: () => null }));
vi.mock('./PersonAuditIssues', () => ({ PersonAuditIssues: () => null }));
vi.mock('./CauseOfDeathSection', () => ({ CauseOfDeathSection: () => null }));
vi.mock('./UploadToFamilySearchDialog', () => ({ UploadToFamilySearchDialog: () => null }));
vi.mock('./UploadToAncestryDialog', () => ({ UploadToAncestryDialog: () => null }));
vi.mock('./LinkPlatformDialog', () => ({ LinkPlatformDialog: () => null }));
vi.mock('./RelationshipModal', () => ({ RelationshipModal: () => null }));
vi.mock('../../hooks/usePersonFamily', () => ({ usePersonFamily: () => ({
  family: {
    person: { id: 'person-1', name: 'Test Person', lifespan: '1900-1980', parents: [], spouses: [], children: [], gender: 'unknown' },
    relatives: {}, photos: { primary: null },
  },
  error: null,
  reload: vi.fn().mockResolvedValue(undefined),
}) }));

import { PersonDetail } from './PersonDetail';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PersonDetail claim saving', () => {
  it('keeps the typed alias open and reports a failed save', async () => {
    getPersonClaims.mockResolvedValue([]);
    addPersonClaim.mockRejectedValue(new Error('Save unavailable'));

    render(
      <MemoryRouter initialEntries={['/person/db-1/person-1']}>
        <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Test Person');
    fireEvent.click(screen.getByRole('button', { name: 'Add alias' }));
    const input = screen.getByRole('textbox', { name: 'Alias' });
    fireEvent.change(input, { target: { value: 'Typed alias' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save alias' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Save unavailable'));
    expect(screen.getByRole('textbox', { name: 'Alias' })).toHaveProperty('value', 'Typed alias');
  });

  it('keeps an alias visible and reports a failed remove', async () => {
    getPersonClaims.mockResolvedValue([{ claimId: 'claim-1', predicate: 'alias', value: 'Existing alias', source: 'local' }]);
    deletePersonClaim.mockRejectedValue(new Error('Remove unavailable'));

    render(
      <MemoryRouter initialEntries={['/person/db-1/person-1']}>
        <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Test Person');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Remove unavailable'));
    expect(screen.getByText('Existing alias')).not.toBeNull();
  });
});
