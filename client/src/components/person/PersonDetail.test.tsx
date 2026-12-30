import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addPersonClaim: vi.fn(),
  deletePersonClaim: vi.fn(),
  getPersonClaims: vi.fn(),
  getPersonOverrides: vi.fn(),
  revertPersonOverride: vi.fn(),
  processAncestryHints: vi.fn(),
  refreshFromProvider: vi.fn(),
  toastError: vi.fn(),
  living: undefined as boolean | undefined,
  reload: vi.fn().mockResolvedValue(undefined),
  personName: 'Test Person',
  birthDate: '1900-01-01',
}));
const { addPersonClaim, deletePersonClaim, getPersonClaims, getPersonOverrides, revertPersonOverride, reload, toastError } = mocks;

vi.mock('../../services/api', () => ({
  api: {
    getIdentities: vi.fn().mockResolvedValue({ canonicalId: 'person-1', identities: [] }),
    getPersonOverrides: mocks.getPersonOverrides,
    getPersonClaims: mocks.getPersonClaims,
    getDatabase: vi.fn().mockResolvedValue({ rootId: 'person-1', name: 'Test' }),
    getAugmentation: vi.fn().mockResolvedValue(null),
    addPersonClaim: mocks.addPersonClaim,
    deletePersonClaim: mocks.deletePersonClaim,
    revertPersonOverride: mocks.revertPersonOverride,
    processAncestryHints: mocks.processAncestryHints,
    refreshFromProvider: mocks.refreshFromProvider,
  },
}));
vi.mock('../../lib/toast', () => ({ default: { error: mocks.toastError, success: vi.fn() } }));
vi.mock('../../context/SidebarContext', () => ({ useSidebar: () => ({ refreshDatabases: vi.fn(), expandDatabase: vi.fn() }) }));
vi.mock('../../hooks/usePageTitle', () => ({ usePageTitle: vi.fn() }));
vi.mock('../favorites/FavoriteButton', () => ({ FavoriteButton: () => null }));
vi.mock('./ProviderDataTable', () => ({
  ProviderDataTable: ({ onProcessAncestryHints, hintsProcessing }: {
    onProcessAncestryHints: () => Promise<void>;
    hintsProcessing: boolean;
  }) => (
    <button type="button" disabled={hintsProcessing} onClick={onProcessAncestryHints}>Process free hints</button>
  ),
}));
vi.mock('./PersonAuditIssues', () => ({ PersonAuditIssues: () => null }));
vi.mock('./CauseOfDeathSection', () => ({ CauseOfDeathSection: () => null }));
vi.mock('./UploadToFamilySearchDialog', () => ({ UploadToFamilySearchDialog: () => null }));
vi.mock('./UploadToAncestryDialog', () => ({ UploadToAncestryDialog: () => null }));
vi.mock('./LinkPlatformDialog', () => ({ LinkPlatformDialog: () => null }));
vi.mock('./RelationshipModal', () => ({ RelationshipModal: () => null }));
vi.mock('../../hooks/usePersonFamily', async () => {
  const { useState } = await import('react');
  return {
    usePersonFamily: () => {
      const [name, setName] = useState(mocks.personName);
      const [birthDate, setBirthDate] = useState(mocks.birthDate);
      reload.mockImplementation(async () => {
        setName('Original Person');
        setBirthDate('1899-01-01');
      });
      return {
        family: {
          person: {
            id: 'person-1', name, lifespan: '1900-', living: mocks.living, parents: [], spouses: [], children: [], gender: 'unknown',
            birth: { date: birthDate },
            sources: [{ fact: 'birth', title: 'Parish Register', page: '12' }],
          },
          relatives: {}, photos: { primary: null },
        },
        error: null,
        reload,
      };
    },
  };
});

import { api } from '../../services/api';
import { PersonDetail } from './PersonDetail';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.personName = 'Test Person';
  mocks.birthDate = '1900-01-01';
  mocks.living = undefined;
});

describe('PersonDetail sources', () => {
  it('shows the sources loaded with the person', async () => {
    getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [] });
    getPersonClaims.mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/person/db-1/person-1']}>
        <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
      </MemoryRouter>,
    );

    const sources = await screen.findByRole('list', { name: 'Birth sources' });
    expect(sources.textContent).toBe('Parish RegisterPage: 12');
  });
});

describe('PersonDetail claim saving', () => {
  it('keeps the typed alias open and reports a failed save', async () => {
    getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [] });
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
    getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [] });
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

  it('reloads the person after reverting a name override', async () => {
    mocks.personName = 'Edited Person';
    getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [], claimOverrides: [] });
    getPersonOverrides
      .mockResolvedValueOnce({
        personOverrides: [{ fieldName: 'display_name', overrideValue: 'Edited Person', originalValue: 'Original Person' }],
        eventOverrides: [],
      })
      .mockResolvedValueOnce({ personOverrides: [], eventOverrides: [] });
    getPersonClaims.mockResolvedValue([]);
    revertPersonOverride.mockResolvedValue({ removed: true });

    render(
      <MemoryRouter initialEntries={['/person/db-1/person-1']}>
        <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Edited Person');
    fireEvent.click(screen.getByRole('button', { name: 'Revert name to original' }));

    await screen.findByText('Original Person');
    expect(reload).toHaveBeenCalledOnce();
    expect(revertPersonOverride).toHaveBeenCalledWith('db-1', 'person-1', {
      entityType: 'person',
      fieldName: 'display_name',
    });
  });

  it('reloads the person after reverting a birth date override', async () => {
    mocks.birthDate = '1910-01-01';
    getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [], claimOverrides: [] });
    getPersonOverrides.mockResolvedValueOnce({
      personOverrides: [],
      eventOverrides: [{ fieldName: 'birth_date', overrideValue: '1910-01-01', originalValue: '1899-01-01' }],
    });
    getPersonClaims.mockResolvedValue([]);
    revertPersonOverride.mockResolvedValue({ removed: true });

    render(
      <MemoryRouter initialEntries={['/person/db-1/person-1']}>
        <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
      </MemoryRouter>,
    );

    await screen.findByText('1910-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Revert birth date to original' }));

    await screen.findByText('1899-01-01');
    expect(reload).toHaveBeenCalledOnce();
    expect(revertPersonOverride).toHaveBeenCalledWith('db-1', 'person-1', {
      entityType: 'vital_event',
      fieldName: 'birth_date',
    });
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

it('reports the provider error when the refresh after processing hints fails', async () => {
  getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [] });
  getPersonClaims.mockResolvedValue([]);
  mocks.processAncestryHints.mockResolvedValue({ errors: [], hintsFound: 1, hintsProcessed: 1 });
  mocks.refreshFromProvider.mockRejectedValue(new Error('Not authenticated - please log in to Ancestry'));

  render(
    <MemoryRouter initialEntries={['/person/tree-1/person-1']}>
      <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
    </MemoryRouter>,
  );
  const processHints = await screen.findByRole('button', { name: 'Process free hints' });
  fireEvent.click(processHints);

  await waitFor(() => expect(toastError).toHaveBeenCalledWith(
    'Failed to refresh from Ancestry: Not authenticated - please log in to Ancestry',
  ));
  expect(mocks.refreshFromProvider).toHaveBeenCalledWith('tree-1', 'person-1', 'ancestry');
  expect((processHints as HTMLButtonElement).disabled).toBe(false);
});

describe('PersonDetail death label', () => {
  it.each([
    [false, 'Unknown'],
    [true, 'Living'],
  ] as const)('labels a missing death date for living=%s as %s', async (living, label) => {
    mocks.living = living;
    getPersonOverrides.mockResolvedValue({ personOverrides: [], eventOverrides: [] });
    getPersonClaims.mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/person/db-1/person-1']}>
        <Routes><Route path="/person/:dbId/:personId" element={<PersonDetail />} /></Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Test Person');
    expect(screen.getByText(`1900-${label}`)).toBeTruthy();
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.queryByText(label === 'Living' ? 'Unknown' : 'Living')).toBeNull();
  });
});
