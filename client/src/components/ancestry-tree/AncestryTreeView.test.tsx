import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AncestryFamilyUnit, AncestryPersonCard, AncestryTreeResult } from '@fsf/shared';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AncestryTreeView } from './AncestryTreeView';

vi.mock('../../services/api', () => ({
  api: { getDatabase: vi.fn(), getAncestryTree: vi.fn(), expandAncestryGeneration: vi.fn() },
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

const person = (name: string, hasMoreAncestors = false): AncestryPersonCard => ({
  id: name,
  name,
  gender: 'male',
  lifespan: '',
  hasMoreAncestors,
});

it('reveals expanded columns, updates loaded depth, and allows hiding and restoring columns', async () => {
  const parents: AncestryFamilyUnit = {
    id: 'parents',
    generation: 1,
    father: person('Parent'),
    fatherParentUnits: [{
      id: 'grandparents',
      generation: 2,
      father: person('Grandparent'),
      fatherParentUnits: [{
        id: 'great-grandparents',
        generation: 3,
        father: person('Expandable ancestor', true),
      }],
    }],
  };

  vi.mocked(api.getAncestryTree).mockResolvedValue({
    rootPerson: person('Root'),
    parentUnits: [parents],
    maxGenerationLoaded: 3,
  });
  const expand = vi.mocked(api.expandAncestryGeneration).mockResolvedValue({
    id: 'expansion-parents',
    generation: 1,
    father: person('New parent'),
    fatherParentUnits: [{
      id: 'expansion-grandparents',
      generation: 2,
      father: person('New grandparent'),
    }],
  });

  render(
    <MemoryRouter initialEntries={['/tree/example/root/columns']}>
      <Routes>
        <Route path="/tree/:dbId/:personId/:viewMode" element={<AncestryTreeView />} />
      </Routes>
    </MemoryRouter>,
  );

  await screen.findByText('of 3 loaded');
  fireEvent.click(screen.getByRole('button', { name: 'Load ancestors' }));
  expect(expand).toHaveBeenCalledWith('example', { fatherId: 'Expandable ancestor' }, 2);
  expect(await screen.findByText('New grandparent')).toBeTruthy();
  expect(screen.getByText('of 5 loaded')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '-' }));
  expect(screen.queryByText('New grandparent')).toBeNull();
  expect(screen.getByText('New parent')).toBeTruthy();
  expect(screen.getByText('of 5 loaded')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '+' }));
  expect(screen.getByText('New grandparent')).toBeTruthy();
});

it('announces the selected view and returns focus to the expanded menu button on Escape', async () => {
  vi.mocked(api.getAncestryTree).mockResolvedValue({
    rootPerson: { id: 'root', name: 'Root Person', gender: 'unknown', lifespan: '1980–', hasMoreAncestors: false },
    parentUnits: [],
    maxGenerationLoaded: 1,
  });
  render(
    <MemoryRouter initialEntries={['/tree/db/root/fan']}>
      <Routes>
        <Route path="/tree/:dbId/:personId/:viewMode" element={<AncestryTreeView />} />
      </Routes>
    </MemoryRouter>,
  );

  const menuButton = await screen.findByRole('button', { name: /Fan Chart/ });
  expect(menuButton.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(menuButton);

  expect(menuButton.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: /Radial pedigree/ }).getAttribute('aria-current')).toBe('page');

  fireEvent.keyDown(window, { key: 'Escape' });

  expect(menuButton.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(menuButton);
});

const treePerson = (id: string, name: string, gender: AncestryPersonCard['gender'] = 'unknown'): AncestryPersonCard => ({
  id, name, gender, lifespan: '', hasMoreAncestors: false,
});

describe('loading ancestors in tree views', () => {
  it.each([
    ['horizontal', 'male', { fatherId: 'target' }],
    ['vertical', 'female', { fatherId: 'target' }],
    ['columns', 'unknown', { fatherId: 'target' }],
  ] as const)('displays the selected person’s parents in %s view', async (view, gender, request) => {
    const tree: AncestryTreeResult = {
      rootPerson: treePerson('root', 'Root Person'),
      parentUnits: [{
        id: 'parents', generation: 1,
        father: treePerson('father', 'Father'),
        mother: treePerson('mother', 'Mother'),
        fatherParentUnits: [{
          id: 'paternal', generation: 2, father: treePerson('grandfather', 'Paternal Grandfather'),
        }],
        motherParentUnits: [{
          id: 'maternal', generation: 2, mother: treePerson('grandmother', 'Maternal Grandmother'),
          motherParentUnits: [{
            id: 'maternal-ancestors', generation: 3,
            ...(view === 'horizontal'
              ? { father: { ...treePerson('target', 'Selected Ancestor', gender), hasMoreAncestors: true } }
              : { mother: { ...treePerson('target', 'Selected Ancestor', gender), hasMoreAncestors: true } }),
          }],
        }],
      }],
      maxGenerationLoaded: 3,
    };
    const expanded: AncestryFamilyUnit = {
      id: 'loaded', generation: 1, father: treePerson('loaded-father', 'Newly Loaded Parent'),
    };
    vi.mocked(api.getAncestryTree).mockResolvedValue(tree);
    vi.mocked(api.expandAncestryGeneration).mockResolvedValue(expanded);

    render(
      <MemoryRouter initialEntries={[`/tree/example/root/${view}`]}>
        <Routes>
          <Route path="/tree/:dbId/:personId/:viewMode" element={<AncestryTreeView />} />
        </Routes>
      </MemoryRouter>,
    );

    if (view === 'vertical') {
      fireEvent.click(await screen.findByTitle('Show ancestors'));
    }
    fireEvent.click(await screen.findByTitle('Load ancestors'));

    expect(await screen.findByRole('link', { name: /^Newly Loaded Parent/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Selected Ancestor/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Paternal Grandfather/ })).toBeTruthy();
    expect(screen.queryByTitle('Load ancestors')).toBeNull();
    expect(api.expandAncestryGeneration).toHaveBeenCalledExactlyOnceWith('example', request, 2);
  });
});
