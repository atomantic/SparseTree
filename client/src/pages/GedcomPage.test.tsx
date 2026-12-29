import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../services/api';
import { GedcomPage } from './GedcomPage';

const realUrl = api.getGedcomExportUrl;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('leaves living people out of the download unless the box is checked', async () => {
  vi.spyOn(api, 'listDatabases').mockResolvedValue([{ id: 'db', rootName: 'Test Tree', personCount: 1 } as never]);
  // A hash keeps the test page from navigating away
  const exportUrl = vi.spyOn(api, 'getGedcomExportUrl').mockReturnValue('#download');
  render(<MemoryRouter><GedcomPage /></MemoryRouter>);

  const select = screen.getByRole('combobox');
  fireEvent.focus(select);
  await screen.findByRole('option', { name: /Test Tree/ });
  fireEvent.change(select, { target: { value: 'db' } });

  const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Include details of living people' });
  const button = screen.getByRole('button', { name: 'Export GEDCOM' });
  expect(box.checked).toBe(false);
  fireEvent.click(button);
  expect(exportUrl).toHaveBeenLastCalledWith('db', false);

  fireEvent.click(box);
  fireEvent.click(button);
  expect(exportUrl).toHaveBeenLastCalledWith('db', true);
  expect(realUrl('db', true)).toMatch(/\/gedcom\/export\/db\?includeLiving=true$/);
  expect(realUrl('db')).toMatch(/\/gedcom\/export\/db$/);
});

it('keeps the file and name on dismiss and sends replacement only when confirmed', async () => {
  const content = '0 HEAD\n0 @I1@ INDI\n1 NAME Ada /Example/\n0 TRLR\n';
  vi.spyOn(api, 'validateGedcom').mockResolvedValue({ valid: true, errors: [] });
  vi.spyOn(api, 'previewGedcom').mockResolvedValue({
    header: {}, individualCount: 1, familyCount: 0, sampleIndividuals: [],
  });
  const importRequest = vi.fn()
    .mockImplementationOnce(() => Response.json({ success: false, error: 'A tree named "family-tree" already exists.' }, { status: 409 }))
    .mockImplementationOnce(() => Response.json({ success: false, error: 'A tree named "family-tree" already exists.' }, { status: 409 }))
    .mockImplementationOnce(() => Response.json({ success: true, data: { dbId: 'family-tree', personCount: 1 } }));
  vi.stubGlobal('fetch', importRequest);
  render(<MemoryRouter><GedcomPage /></MemoryRouter>);

  const fileInput = screen.getByLabelText('Select GEDCOM File');
  fireEvent.change(fileInput, { target: { files: [new File([content], 'Family Tree.ged')] } });
  const name = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Database Name' });
  const importButton = screen.getByRole('button', { name: 'Import GEDCOM' });

  fireEvent.click(importButton);
  let dialog = await screen.findByRole('dialog', { name: 'Replace existing tree?' });
  expect(within(dialog).getByText(/family-tree/)).toBeTruthy();
  expect(within(dialog).getByText(/Local edits stay attached to/)).toBeTruthy();
  expect(importRequest).toHaveBeenCalledTimes(1);
  expect(JSON.parse(importRequest.mock.calls[0][1].body)).toEqual({ content, dbName: 'Family-Tree' });

  fireEvent.click(within(dialog).getByRole('button', { name: 'Change name' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(name.value).toBe('Family-Tree');
  expect(importRequest).toHaveBeenCalledTimes(1);

  fireEvent.click(importButton);
  dialog = await screen.findByRole('dialog', { name: 'Replace existing tree?' });
  expect(importRequest).toHaveBeenCalledTimes(2);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Replace tree' }));

  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Database Name' })).toBeNull());
  expect(importRequest).toHaveBeenCalledTimes(3);
  expect(JSON.parse(importRequest.mock.calls[2][1].body)).toEqual({ content, dbName: 'Family-Tree', replace: true });
});
