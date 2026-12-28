import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AncestryUpdatePage } from './AncestryUpdatePage';

vi.mock('../../services/api', () => ({
  api: {
    getDatabase: vi.fn(async (dbId: string) => ({
      id: dbId,
      filename: 'tree.json',
      personCount: 1,
      rootId: dbId,
    })),
    validateAncestryUpdateRoot: vi.fn(async () => ({
      valid: true,
      hasAncestryLink: true,
      personName: 'Example Person',
    })),
    getAncestryUpdateStatus: vi.fn(async () => ({
      running: true,
      dbId: 'tree-1',
      operationId: 'update-1',
      progress: null,
    })),
    cancelAncestryUpdate: vi.fn(async () => ({ message: 'Cancellation requested' })),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function openTree(dbId: string) {
  render(
    <MemoryRouter initialEntries={[`/update/${dbId}`]}>
      <Routes><Route path="/update/:dbId" element={<AncestryUpdatePage />} /></Routes>
    </MemoryRouter>,
  );
}

it('lets a newly opened page cancel the running update for its tree', async () => {
  openTree('tree-1');
  const cancel = await screen.findByRole<HTMLButtonElement>('button', { name: 'Cancel' });
  expect(cancel.disabled).toBe(false);
  expect(screen.getByRole('heading', { name: 'Progress' })).toBeTruthy();

  fireEvent.click(cancel);
  expect(api.cancelAncestryUpdate).toHaveBeenCalledWith('tree-1');
});

it('keeps Cancel disabled for a different tree', async () => {
  openTree('tree-2');
  const cancel = await screen.findByRole<HTMLButtonElement>('button', { name: 'Cancel' });
  expect(cancel.disabled).toBe(true);
  expect(screen.queryByRole('heading', { name: 'Progress' })).toBeNull();
});
