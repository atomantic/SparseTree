import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { addPersonClaim, deletePersonClaim, getPersonClaims, reload, toastError } = vi.hoisted(() => ({
  addPersonClaim: vi.fn(),
  deletePersonClaim: vi.fn(),
  getPersonClaims: vi.fn(),
  toastError: vi.fn(),
  reload: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../services/api', () => ({
  api: {
    getIdentities: vi.fn().mockResolvedValue({ canonicalId: 'person-1', identities: [] }),
    getPersonOverrides: vi.fn().mockResolvedValue({ personOverrides: [], eventOverrides: [], claimOverrides: [] }),
    revertPersonOverride: vi.fn().mockResolvedValue(undefined),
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
  reload,
}) }));

import { api } from '../../services/api';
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

it.each(['birth', 'death'] as const)('offers a revert action for an applied %s place', async eventType => {
  const fieldName = `${eventType}_place`;
  const unchanged = { personOverrides: [], eventOverrides: [], claimOverrides: [] };
  vi.mocked(api.getPersonOverrides).mockResolvedValueOnce({
    ...unchanged,
    eventOverrides: [{
      overrideId: 'place-override',
      entityType: 'vital_event',
      entityId: '1',
      fieldName,
      originalValue: null,
      overrideValue: 'York',
      source: 'ancestry',
      createdAt: '2026-12-29T00:00:00Z',
      updatedAt: '2026-12-29T00:00:00Z',
    }],
  });
  getPersonClaims.mockResolvedValue([]);

  render(
    <MemoryRouter initialEntries={['/person/db-1/person-1']}>
      <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
    </MemoryRouter>,
  );

  const buttonName = `Revert ${eventType} place to original`;
  fireEvent.click(await screen.findByRole('button', { name: buttonName }));
  await waitFor(() => {
    expect(api.revertPersonOverride).toHaveBeenCalledWith('db-1', 'person-1', { entityType: 'vital_event', fieldName });
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: buttonName })).toBeNull();
  });
});
