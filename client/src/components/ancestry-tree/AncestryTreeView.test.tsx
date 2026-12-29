import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AncestryFamilyUnit, AncestryPersonCard, AncestryTreeResult, MapData } from '@fsf/shared';
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from '../../lib/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AncestryTreeView } from './AncestryTreeView';

vi.mock('../../services/api', () => ({
  api: { getDatabase: vi.fn(), getAncestryTree: vi.fn(), getAncestryMapData: vi.fn(), expandAncestryGeneration: vi.fn() },
}));
vi.mock('./views/FanChartView', () => ({ FanChartView: () => null }));
vi.mock('./views/MigrationMapView', () => ({
  MigrationMapView: ({ onReload }: { onReload: () => void }) => (
    <button onClick={onReload}>Reload map</button>
  ),
}));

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
        <Route path="/tree/:dbId" element={<AncestryTreeView />} />
        <Route path="/tree/:dbId/:personId/:viewMode" element={<AncestryTreeView />} />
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

function renderTreeRoute(initialPath: string) {
  window.history.replaceState(null, '', initialPath);
  let navigate: ReturnType<typeof useNavigate>;
  function NavigationProbe() {
    navigate = useNavigate();
    return null;
  }
  return {
    ...render(
      <BrowserRouter>
        <NavigationProbe />
        <Routes>
          <Route path="/tree/:dbId" element={<AncestryTreeView />} />
          <Route path="/tree/:dbId/:personId" element={<AncestryTreeView />} />
          <Route path="/tree/:dbId/:personId/:viewMode" element={<AncestryTreeView />} />
        </Routes>
      </BrowserRouter>,
    ),
    navigate: (path: string) => navigate(path),
  };
}

function ancestryResult(name: string): AncestryTreeResult {
  return { rootPerson: person(name), parentUnits: [], maxGenerationLoaded: 1 };
}

it('follows person history and resolves the sidebar tree to its own root on a fresh mount', async () => {
  vi.mocked(api.getDatabase).mockResolvedValue(existingDatabase);
  vi.mocked(api.getAncestryTree).mockImplementation(async (_dbId, personId) => ancestryResult(personId));

  const { navigate, unmount } = renderTreeRoute('/tree/first/person-one/fan');
  expect(await screen.findByText('person-one')).toBeTruthy();
  await act(() => navigate('/tree/first/person-two/fan'));
  expect(await screen.findByText('person-two')).toBeTruthy();

  await act(() => window.history.back());
  expect(await screen.findByText('person-one')).toBeTruthy();
  await act(() => window.history.forward());
  expect(await screen.findByText('person-two')).toBeTruthy();

  vi.mocked(api.getAncestryTree).mockClear();
  await act(() => navigate('/tree/existing'));
  expect(await screen.findByText('root')).toBeTruthy();
  expect(api.getAncestryTree).toHaveBeenCalledExactlyOnceWith('existing', 'root', 10);
  const canonicalPath = window.location.pathname;
  expect(canonicalPath).toBe('/tree/existing/root/fan');

  unmount();
  renderTreeRoute(canonicalPath);
  expect(await screen.findByText('root')).toBeTruthy();
  expect(api.getDatabase).toHaveBeenCalledExactlyOnceWith('existing');
});

it.each([
  ['/tree/example/second/fan', 'Second person'],
  ['/tree/example/first/columns', 'Current view'],
])('ignores an obsolete ancestry response after navigating to %s', async (nextPath, currentName) => {
  let resolvePreviousRequest!: (result: AncestryTreeResult) => void;
  const previousRequest = new Promise<AncestryTreeResult>(resolve => {
    resolvePreviousRequest = resolve;
  });
  vi.mocked(api.getAncestryTree)
    .mockReturnValueOnce(previousRequest)
    .mockResolvedValueOnce(ancestryResult(currentName));

  const { navigate } = renderTreeRoute('/tree/example/first/fan');
  expect(api.getAncestryTree).toHaveBeenCalledExactlyOnceWith('example', 'first', 10);
  await act(() => navigate(nextPath));
  expect(await screen.findAllByText(currentName)).not.toHaveLength(0);

  await act(async () => resolvePreviousRequest(ancestryResult('Obsolete person')));
  expect(screen.queryAllByText('Obsolete person')).toHaveLength(0);
  expect(screen.getAllByText(currentName)).not.toHaveLength(0);
});

it('reloads the map and ignores a late map error after returning to the tree', async () => {
  let rejectMapReload!: (error: Error) => void;
  const mapReload = new Promise<MapData>((_resolve, reject) => {
    rejectMapReload = reject;
  });
  vi.mocked(api.getAncestryMapData)
    .mockResolvedValueOnce({
      persons: [],
      ungeocoded: [],
      notFoundPlaces: [],
      geocodeStats: { resolved: 0, pending: 0, notFound: 0, error: 0, total: 0 },
    })
    .mockReturnValueOnce(mapReload);
  vi.mocked(api.getAncestryTree).mockResolvedValueOnce(ancestryResult('Current person'));

  const { navigate } = renderTreeRoute('/tree/example/first/map');
  fireEvent.click(await screen.findByRole('button', { name: 'Reload map' }));
  expect(api.getAncestryMapData).toHaveBeenCalledTimes(2);
  await act(() => navigate('/tree/example/first/fan'));
  expect(await screen.findByText('Current person')).toBeTruthy();

  await act(async () => rejectMapReload(new Error('Obsolete map error')));
  expect(screen.queryByText('Error: Obsolete map error')).toBeNull();
  expect(screen.getByText('Current person')).toBeTruthy();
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
