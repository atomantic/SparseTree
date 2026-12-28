import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../services/api';
import { GedcomPage } from './GedcomPage';

const realUrl = api.getGedcomExportUrl;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
