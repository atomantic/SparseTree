import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../services/api';
import { Dashboard } from './Dashboard';

vi.mock('../services/api', () => ({
  api: { listDatabases: vi.fn(), getOnThisDay: vi.fn(), deleteDatabase: vi.fn() },
}));

beforeEach(() => {
  vi.mocked(api.listDatabases).mockResolvedValue([{
    id: 'root',
    rootId: 'root',
    rootName: 'Test Root',
    filename: 'root.json',
    personCount: 42,
  }]);
  vi.mocked(api.getOnThisDay).mockResolvedValue([]);
});

afterEach(cleanup);

it('focuses Cancel in the remove-root confirmation and restores focus after Escape', async () => {
  render(<MemoryRouter><Dashboard /></MemoryRouter>);

  const trigger = await screen.findByRole('button', { name: 'Remove root' });
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: 'Remove Root?' });
  const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
  const remove = within(dialog).getByRole('button', { name: 'Remove' });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(remove);
  fireEvent.keyDown(remove, { key: 'Tab' });
  expect(document.activeElement).toBe(cancel);

  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(api.deleteDatabase).not.toHaveBeenCalled();
});
