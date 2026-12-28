import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AncestryTreeView } from './AncestryTreeView';

vi.mock('../../services/api', () => ({
  api: { getDatabase: vi.fn(), getAncestryTree: vi.fn() },
}));
vi.mock('./views/FanChartView', () => ({ FanChartView: () => null }));

afterEach(cleanup);

const existingDatabase = { id: 'existing', rootId: 'root', filename: 'existing.json', personCount: 1 };

function LocationPath() {
  return <output>{useLocation().pathname}</output>;
}

function openFirstTree() {
  vi.mocked(api.getAncestryTree).mockResolvedValue({
    rootPerson: { id: 'root', name: 'Existing Root', gender: 'unknown', lifespan: '', hasMoreAncestors: false },
    parentUnits: [],
    maxGenerationLoaded: 1,
  });

  render(
    <MemoryRouter initialEntries={['/tree/first']}>
      <Link to="/tree/existing">Open existing tree</Link>
      <LocationPath />
      <Routes>
        <Route path="/tree/:dbId/:personId?/:viewMode?" element={<AncestryTreeView />} />
      </Routes>
    </MemoryRouter>,
  );
}

it('shows a dashboard link for a missing tree and recovers when opening an existing tree', async () => {
  vi.mocked(api.getDatabase)
    .mockRejectedValueOnce(new Error('Database first not found'))
    .mockResolvedValueOnce(existingDatabase);
  openFirstTree();

  expect(await screen.findByText('Error: Database first not found')).toBeTruthy();
  expect(screen.queryByText('Loading ancestry tree...')).toBeNull();
  expect(screen.getByRole('link', { name: 'Back to Dashboard' }).getAttribute('href')).toBe('/');

  fireEvent.click(screen.getByRole('link', { name: 'Open existing tree' }));
  expect(await screen.findByText('Existing Root')).toBeTruthy();
  expect(screen.queryByText('Error: Database first not found')).toBeNull();
  expect(screen.getByText('/tree/existing/root/fan')).toBeTruthy();
  expect(api.getAncestryTree).toHaveBeenCalledExactlyOnceWith('existing', 'root', 10);
});

it('ignores a failed lookup after navigating to another tree', async () => {
  let rejectPreviousLookup!: (error: Error) => void;
  const previousLookup = new Promise<never>((_resolve, reject) => {
    rejectPreviousLookup = reject;
  });
  vi.mocked(api.getDatabase)
    .mockReturnValueOnce(previousLookup)
    .mockResolvedValueOnce(existingDatabase);
  openFirstTree();

  fireEvent.click(screen.getByRole('link', { name: 'Open existing tree' }));
  expect(await screen.findByText('Existing Root')).toBeTruthy();

  await act(async () => rejectPreviousLookup(new Error('Old lookup failed')));
  expect(screen.queryByText('Error: Old lookup failed')).toBeNull();
  expect(screen.getByText('Existing Root')).toBeTruthy();
});
