import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { UploadToAncestryDialog } from './UploadToAncestryDialog';

afterEach(cleanup);

it.each([false, true])('offers a local photo when Ancestry photo presence is %s', async fsHasPhoto => {
  vi.spyOn(api, 'compareForAncestryUpload').mockResolvedValue({
    differences: [],
    photo: {
      localPhotoUrl: '/augment/person/familysearch-photo',
      localPhotoPath: '/photos/person-familysearch.jpg',
      fsHasPhoto,
      photoDiffers: true,
    },
    ancestryData: {},
    localData: {},
  });
  const upload = vi.spyOn(api, 'uploadToAncestry').mockResolvedValue({
    success: true,
    uploaded: ['photo'],
    errors: [],
  });

  render(<UploadToAncestryDialog dbId="db" personId="person" onClose={vi.fn()} />);
  const photo = await screen.findByRole<HTMLInputElement>('checkbox', { name: /profile photo/i });
  expect(photo.checked).toBe(!fsHasPhoto);
  if (fsHasPhoto) fireEvent.click(photo);

  fireEvent.click(screen.getByRole('button', { name: 'Upload (1)' }));
  await waitFor(() => expect(upload).toHaveBeenCalledWith('db', 'person', ['photo']));
});

it('offers only the failed field after a partial upload', async () => {
  const name = { field: 'name', label: 'Name', localValue: 'New Name', fsValue: 'Old Name', canUpload: true };
  const birthDate = { field: 'birthDate', label: 'Birth Date', localValue: '1878', fsValue: '1877', canUpload: true };
  const deathPlace = { field: 'deathPlace', label: 'Death Place', localValue: 'New Place', fsValue: 'Old Place', canUpload: true };
  const comparison = {
    photo: { localPhotoUrl: null, localPhotoPath: null, fsHasPhoto: false, photoDiffers: false },
    ancestryData: {},
    localData: {},
  };
  vi.spyOn(api, 'compareForAncestryUpload')
    .mockResolvedValueOnce({ ...comparison, differences: [name, birthDate, deathPlace] })
    .mockResolvedValueOnce({ ...comparison, differences: [birthDate, deathPlace] });
  vi.spyOn(api, 'uploadToAncestry').mockResolvedValue({
    success: false,
    uploaded: ['name'],
    errors: [{ field: 'birthDate', error: 'Edit failed' }],
  });

  render(<UploadToAncestryDialog dbId="db" personId="person" onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: /^death place/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Upload (2)' }));

  const retry = await screen.findByRole<HTMLButtonElement>('button', { name: 'Upload (1)' });
  expect(retry.disabled).toBe(false);
  expect(screen.queryByRole('checkbox', { name: /^name/i })).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^birth date/i }).checked).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^death place/i }).checked).toBe(false);
  expect(screen.getByRole('alert').textContent).toContain('birthDate: Edit failed');
});

it('retries a failed comparison without repeating the upload', async () => {
  const name = { field: 'name', label: 'Name', localValue: 'New Name', fsValue: 'Old Name', canUpload: true };
  const comparison = {
    differences: [name],
    photo: { localPhotoUrl: null, localPhotoPath: null, fsHasPhoto: false, photoDiffers: false },
    ancestryData: {},
    localData: {},
  };
  const compare = vi.spyOn(api, 'compareForAncestryUpload')
    .mockRejectedValueOnce(new Error('Ancestry is unreachable'))
    .mockResolvedValueOnce(comparison);
  const upload = vi.spyOn(api, 'uploadToAncestry');

  render(<UploadToAncestryDialog dbId="db" personId="person" onClose={vi.fn()} />);
  expect(await screen.findByText('Ancestry is unreachable')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.getByText('Comparing with Ancestry...')).toBeTruthy();
  expect(await screen.findByRole('checkbox', { name: /^name/i })).toBeTruthy();
  expect(screen.queryByText('Ancestry is unreachable')).toBeNull();
  expect(compare).toHaveBeenCalledTimes(2);
  expect(upload).not.toHaveBeenCalled();
});

it('renders long Ancestry values in full', async () => {
  const longValue = 'Gloucestershire Parish Church of St Mary the Virgin, Nailsworth, Gloucestershire, England, United Kingdom';
  vi.spyOn(api, 'compareForAncestryUpload').mockResolvedValue({
    differences: [{ field: 'birthPlace', label: 'Birth Place', localValue: longValue, fsValue: 'Short', canUpload: true }],
    photo: { localPhotoUrl: null, localPhotoPath: null, fsHasPhoto: false, photoDiffers: false },
    ancestryData: {},
    localData: {},
  });

  render(<UploadToAncestryDialog dbId="db" personId="person" onClose={vi.fn()} />);
  const value = await screen.findByText(longValue);
  expect(value.className).toContain('break-words');
  expect(value.className).not.toContain('truncate');
});
