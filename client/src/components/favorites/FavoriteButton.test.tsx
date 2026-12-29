import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { FavoriteButton } from './FavoriteButton';

vi.mock('../../services/api', () => ({
  api: {
    getDbFavorite: vi.fn(),
    getFavoriteTags: vi.fn(),
    addDbFavorite: vi.fn(),
    updateDbFavorite: vi.fn(),
    removeDbFavorite: vi.fn(),
  },
}));

const favorite = {
  isFavorite: true,
  whyInteresting: 'Moved to Paris',
  addedAt: '2026-12-26',
  tags: ['immigrant'],
};

beforeEach(() => {
  vi.mocked(api.getFavoriteTags).mockResolvedValue({ presetTags: [], allTags: [] });
});

afterEach(cleanup);

it('gives the favorite form accessible names, traps Tab, and restores focus after Escape', async () => {
  vi.mocked(api.getDbFavorite).mockResolvedValue(favorite);
  render(<FavoriteButton dbId="db" personId="person" showLabel />);

  const trigger = await screen.findByRole('button', { name: 'Favorite' });
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: 'Edit Favorite' });
  const reason = within(dialog).getByRole('textbox', { name: 'Why is this person interesting?' });
  await waitFor(() => expect(document.activeElement).toBe(reason));
  expect(within(dialog).getByRole('textbox', { name: 'Tags (optional)' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: 'Remove tag immigrant' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: 'Remove from Favorites' })).toBeTruthy();

  const close = within(dialog).getByRole('button', { name: 'Close' });
  const save = within(dialog).getByRole('button', { name: 'Save' });
  close.focus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(save);
  fireEvent.keyDown(save, { key: 'Tab' });
  expect(document.activeElement).toBe(close);

  // Browsers dispatch cancel when Escape is pressed on a modal dialog.
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('preserves an unsaved favorite draft and retries after an inline save error', async () => {
  vi.mocked(api.getDbFavorite).mockResolvedValue(null);
  vi.mocked(api.addDbFavorite)
    .mockRejectedValueOnce(new Error('Storage unavailable'))
    .mockResolvedValueOnce({ favorite });
  render(<FavoriteButton dbId="db" personId="person" showLabel />);

  const trigger = screen.getByRole<HTMLButtonElement>('button', { name: 'Add to Favorites' });
  await waitFor(() => expect(trigger.disabled).toBe(false));
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Add to Favorites' });
  const reason = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Why is this person interesting?' });
  const tags = within(dialog).getByRole('textbox', { name: 'Tags (optional)' });
  fireEvent.change(reason, { target: { value: 'Moved to Paris' } });
  fireEvent.change(tags, { target: { value: 'immigrant' } });
  fireEvent.keyDown(tags, { key: 'Enter' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

  expect((await within(dialog).findByRole('alert')).textContent).toContain('Storage unavailable');
  expect(reason.value).toBe('Moved to Paris');
  expect(within(dialog).getByRole('button', { name: 'Remove tag immigrant' })).toBeTruthy();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.addDbFavorite).toHaveBeenLastCalledWith('db', 'person', 'Moved to Paris', ['immigrant']);
  expect(document.activeElement).toBe(trigger);
});

it('removes a favorite through the button inside the dialog', async () => {
  vi.mocked(api.getDbFavorite).mockResolvedValue(favorite);
  vi.mocked(api.removeDbFavorite).mockResolvedValue({ removed: true });
  const onFavoriteChange = vi.fn();
  render(<FavoriteButton dbId="db" personId="person" showLabel onFavoriteChange={onFavoriteChange} />);

  const trigger = await screen.findByRole('button', { name: 'Favorite' });
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Edit Favorite' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from Favorites' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.removeDbFavorite).toHaveBeenCalledWith('db', 'person');
  expect(onFavoriteChange).toHaveBeenCalledWith(false);
  expect(document.activeElement).toBe(trigger);
});
