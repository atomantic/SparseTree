import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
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

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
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

it.each([0, 2])('shows the run with %i errors and uses the matching completion toast', async errors => {
  let stream: UpdateStream | undefined;
  class UpdateStream {
    onmessage?: (event: MessageEvent) => void;
    close = vi.fn();

    constructor() {
      stream = this;
    }
  }
  vi.stubGlobal('EventSource', UpdateStream);
  openTree('tree-2');
  await screen.findByText('Example Person');
  fireEvent.click(screen.getByRole('button', { name: 'Start Update' }));

  const message = `Completed: 1 persons, 0 hints processed, ${errors} errors`;
  act(() => stream?.onmessage?.(new MessageEvent('message', {
    data: JSON.stringify({
      type: 'completed',
      queueSize: 1,
      processedCount: 1,
      stats: { hintsProcessed: 0, errors },
      message,
    }),
  })));

  expect(screen.getByText('Errors').previousElementSibling?.textContent).toBe(String(errors));
  expect(stream?.close).toHaveBeenCalled();
  if (errors > 0) {
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(toast.success).not.toHaveBeenCalled();
  } else {
    expect(toast.success).toHaveBeenCalledWith('Update complete: 0 hints processed');
    expect(toast.error).not.toHaveBeenCalled();
  }
});
