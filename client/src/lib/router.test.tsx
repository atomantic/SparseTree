import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import {
  BrowserRouter, Link, MemoryRouter, Navigate, Outlet, Route, Routes,
  useLocation, useNavigate, useNavigationType, useParams, useSearchParams,
} from './router';

afterEach(cleanup);

// Captured with React Router 7.18.8 matchRoutes, including routes that redirect.
const routeCases: [string, string, Record<string, string>][] = [
  ['/', '(index)', {}],
  ['/tree/family', 'tree/:dbId', { dbId: 'family' }],
  ['/tree/family/ABC', 'tree/:dbId/:personId', { dbId: 'family', personId: 'ABC' }],
  ['/tree/family/ABC/fan', 'tree/:dbId/:personId/:viewMode', { dbId: 'family', personId: 'ABC', viewMode: 'fan' }],
  ['/person/family/ABC', 'person/:dbId/:personId', { dbId: 'family', personId: 'ABC' }],
  ['/search/family', 'search/:dbId', { dbId: 'family' }],
  ['/path/family', 'path/:dbId', { dbId: 'family' }],
  ['/indexer', 'indexer', {}],
  ['/providers', 'providers', {}],
  ['/providers/genealogy', 'providers/genealogy', {}],
  ['/providers/genealogy/new', 'providers/genealogy/new', {}],
  ['/providers/genealogy/old/edit', 'providers/genealogy/:id/edit', { id: 'old' }],
  ['/providers/scraper', 'providers/scraper', {}],
  ['/settings/browser', 'settings/browser', {}],
  ['/settings/reports', 'settings/reports', {}],
  ['/tools/gedcom', 'tools/gedcom', {}],
  ['/deaths', 'deaths', {}],
  ['/favorites', 'favorites', {}],
  ['/favorites/sparse-tree/family', 'favorites/sparse-tree/:dbId', { dbId: 'family' }],
  ['/favorites/sparse-tree/family/map', 'favorites/sparse-tree/:dbId/map', { dbId: 'family' }],
  ['/db/family/favorites', 'db/:dbId/favorites', { dbId: 'family' }],
  ['/db/family/stats', 'db/:dbId/stats', { dbId: 'family' }],
  ['/db/family/integrity', 'db/:dbId/integrity', { dbId: 'family' }],
  ['/db/family/integrity/tree', 'db/:dbId/integrity/:tab', { dbId: 'family', tab: 'tree' }],
  ['/verify/family', 'verify/:dbId', { dbId: 'family' }],
  ['/db/family/audit', 'db/:dbId/audit', { dbId: 'family' }],
  ['/db/family/audit/tree', 'db/:dbId/audit/:tab', { dbId: 'family', tab: 'tree' }],
  ['/db/family/ancestry-update', 'db/:dbId/ancestry-update', { dbId: 'family' }],
  ['/PROVIDERS/GENEALOGY/NEW/', 'providers/genealogy/new', {}],
  ['/provid%65rs/genealogy', 'providers/genealogy', {}],
  ['/TREE/Family/ABC/FAN/', 'tree/:dbId/:personId/:viewMode', { dbId: 'Family', personId: 'ABC', viewMode: 'FAN' }],
  ['/person/family/A%2FB', 'person/:dbId/:personId', { dbId: 'family', personId: 'A/B' }],
  ['/person/family/A%2fB', 'person/:dbId/:personId', { dbId: 'family', personId: 'A/B' }],
  ['/person/family/A%252FB', 'person/:dbId/:personId', { dbId: 'family', personId: 'A/B' }],
  ['/person/family/pi%C3%B1a', 'person/:dbId/:personId', { dbId: 'family', personId: 'piña' }],
  ['/person/a%20b/a+b', 'person/:dbId/:personId', { dbId: 'a b', personId: 'a+b' }],
  ['/person/a%20b/%E0%A4%A', 'person/:dbId/:personId', { dbId: 'a%20b', personId: '%E0%A4%A' }],
  ['/person/a%20b/%ZZ', 'person/:dbId/:personId', { dbId: 'a%20b', personId: '%ZZ' }],
  ['/tree/family//', 'tree/:dbId', { dbId: 'family' }],
  ['/tree//family', '*', {}],
  ['/indexer?rootId=ABC#top', 'indexer', {}],
  ['/db/family/audit/tree/', 'db/:dbId/audit/:tab', { dbId: 'family', tab: 'tree' }],
  ['/db/family/audit/tree/extra', '*', {}],
  ['/missing', '*', {}],
  ['/favorites//', 'favorites', {}],
];

type DeclaredRoute = { path?: string; index?: boolean; children?: ReactNode };
const layout = App().props.children as ReactElement<DeclaredRoute>;
const appRoutes = Children.toArray(layout.props.children).filter(
  (child): child is ReactElement<DeclaredRoute> => isValidElement<DeclaredRoute>(child),
);

function MatchProbe({ pattern }: { pattern: string }) {
  const params = useParams();
  return <output data-testid="match">{JSON.stringify([pattern, params])}</output>;
}

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="location">{pathname + search + hash}</output>;
}

function AppRouteProbes() {
  return (
    <>
      <LocationProbe />
      <Routes>
        <Route path={layout.props.path} element={<Outlet />}>
          {appRoutes.map(({ props: { path, index } }) => (
            <Route key={path ?? '(index)'} path={path} index={index} element={<MatchProbe pattern={path ?? '(index)'} />} />
          ))}
        </Route>
      </Routes>
    </>
  );
}

describe('production route matching', () => {
  it('has a captured result for each declared route', () => {
    expect(new Set(routeCases.flatMap(([, pattern]) => pattern ? [pattern] : []))).toEqual(
      new Set(appRoutes.map(({ props }) => props.path ?? '(index)')),
    );
  });

  it.each(routeCases)('resolves %s after direct entry, link navigation, and Back', async (address, pattern, params) => {
    const source = '/indexer?source=history';
    const view = (
      <BrowserRouter>
        <Link to={address}>Open page</Link>
        <Link to={source}>Leave page</Link>
        <AppRouteProbes />
      </BrowserRouter>
    );
    const checkRoute = () => {
      expect(screen.getByTestId('location').textContent).toBe(address);
      expect(JSON.parse(screen.getByTestId('match').textContent!)).toEqual([pattern, params]);
    };

    window.history.replaceState(null, '', address);
    render(view);
    checkRoute();

    fireEvent.click(screen.getByRole('link', { name: 'Leave page' }));
    expect(screen.getByTestId('location').textContent).toBe(source);
    await act(async () => window.history.back());
    checkRoute();

    await act(async () => window.history.forward());
    expect(screen.getByTestId('location').textContent).toBe(source);
    fireEvent.click(screen.getByRole('link', { name: 'Open page' }));
    checkRoute();
  });

  it('prefers a literal route to a parameter route listed first', () => {
    render(
      <MemoryRouter initialEntries={['/providers/genealogy/new']}>
        <Routes>
          <Route path="/providers/genealogy/:id" element={<MatchProbe pattern="provider" />} />
          <Route path="/providers/genealogy/new" element={<MatchProbe pattern="new" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('match').textContent).toBe('["new",{}]');
  });
});

describe('catch-all routes', () => {
  it.each([
    ['/a/b', ['literal', {}]],
    ['/a/c', ['param', { x: 'c' }]],
    ['/a', ['splat', {}]],
    ['/a/b/c', ['splat', {}]],
    ['/', ['splat', {}]],
  ])('resolves %s to %j when the catch-all is listed first', (address, expected) => {
    render(
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="*" element={<MatchProbe pattern="splat" />} />
          <Route path="a/:x" element={<MatchProbe pattern="param" />} />
          <Route path="a/b" element={<MatchProbe pattern="literal" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(JSON.parse(screen.getByTestId('match').textContent!)).toEqual(expected);
  });
});

describe('browser history', () => {
  it('allows native link behavior when a click is modified, targets a new window, or is cancelled', () => {
    window.history.replaceState(null, '', '/');
    const cancel = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <BrowserRouter>
        <Link to="/ordinary">Ordinary</Link>
        <Link to="/new" target="_blank">New window</Link>
        <Link to="/cancelled" onClick={cancel}>Cancelled</Link>
        <LocationProbe />
      </BrowserRouter>,
    );
    const ordinary = screen.getByRole('link', { name: 'Ordinary' });
    expect(ordinary.getAttribute('href')).toBe('/ordinary');
    function checkNativeClick(link: HTMLElement, options?: MouseEventInit) {
      const observed = vi.fn((event: MouseEvent) => {
        const wasPrevented = event.defaultPrevented;
        // Observe the click after React handles it, then keep the test page open.
        event.preventDefault();
        return wasPrevented;
      });
      document.addEventListener('click', observed, { once: true });
      fireEvent.click(link, options);
      expect(observed).toHaveReturnedWith(false);
    }
    for (const options of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      checkNativeClick(ordinary, options);
    }
    checkNativeClick(screen.getByRole('link', { name: 'New window' }));
    expect(fireEvent.click(screen.getByRole('link', { name: 'Cancelled' }))).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.getByTestId('location').textContent).toBe('/');
    expect(fireEvent.click(ordinary)).toBe(false);
    expect(screen.getByTestId('location').textContent).toBe('/ordinary');
  });

  it('replaces the current entry for a link to the same address and for a redirect', async () => {
    window.history.replaceState(null, '', '/before');
    render(
      <BrowserRouter>
        <Link to="/page?q=one#top">Page</Link>
        <Link to="/old">Old address</Link>
        <LocationProbe />
        <Routes>
          <Route path="/old" element={<Navigate to="/new" replace />} />
        </Routes>
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Page' }));
    fireEvent.click(screen.getByRole('link', { name: 'Page' }));
    await act(async () => window.history.back());
    expect(screen.getByTestId('location').textContent).toBe('/before');
    fireEvent.click(screen.getByRole('link', { name: 'Old address' }));
    expect(screen.getByTestId('location').textContent).toBe('/new');
    await act(async () => window.history.back());
    expect(screen.getByTestId('location').textContent).toBe('/before');
  });

  it('persists queries and tab paths while keeping the search parameter object stable', async () => {
    const observe = vi.fn();
    function Filters() {
      const [params, setParams] = useSearchParams();
      observe(params, useNavigationType());
      return (
        <>
          <button onClick={() => setParams({ q: 'two words' })}>Edit</button>
          <button onClick={() => setParams(new URLSearchParams('q=latest'), { replace: true })}>Replace</button>
          <Link to="/db/family/audit/tree?q=latest">Audit tree</Link>
          <LocationProbe />
        </>
      );
    }

    window.history.replaceState(null, '', '/db/family/audit/overview?q=initial');
    const view = <BrowserRouter><Filters /></BrowserRouter>;
    const { unmount } = render(view);
    expect(observe).toHaveBeenLastCalledWith(new URLSearchParams('q=initial'), 'POP');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByTestId('location').textContent).toBe('/db/family/audit/overview?q=two+words');
    expect(observe).toHaveBeenLastCalledWith(new URLSearchParams('q=two+words'), 'PUSH');
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(observe).toHaveBeenLastCalledWith(new URLSearchParams('q=latest'), 'REPLACE');
    const [lastParams] = observe.mock.lastCall!;
    fireEvent.click(screen.getByRole('link', { name: 'Audit tree' }));
    expect(observe.mock.lastCall?.[0]).toBe(lastParams);
    expect(screen.getByTestId('location').textContent).toBe('/db/family/audit/tree?q=latest');

    unmount();
    render(view);
    expect(screen.getByTestId('location').textContent).toBe('/db/family/audit/tree?q=latest');
    await act(async () => window.history.back());
    expect(screen.getByTestId('location').textContent).toBe('/db/family/audit/overview?q=latest');
    expect(observe).toHaveBeenLastCalledWith(new URLSearchParams('q=latest'), 'POP');
    await act(async () => window.history.back());
    expect(screen.getByTestId('location').textContent).toBe('/db/family/audit/overview?q=initial');
    await act(async () => window.history.forward());
    expect(screen.getByTestId('location').textContent).toBe('/db/family/audit/overview?q=latest');
  });

  it('refuses external navigation before changing the location', () => {
    let navigate: ReturnType<typeof useNavigate>;
    function NavigationProbe() {
      navigate = useNavigate();
      return null;
    }

    window.history.replaceState(null, '', '/safe');
    render(<BrowserRouter><NavigationProbe /></BrowserRouter>);

    for (const address of ['//example.com', '/\\example.com', '/\t/example.com', 'https://example.com', window.location.origin + '/same-origin', '/folder/..//example.com']) {
      expect(() => navigate(address)).toThrow('Refusing to navigate outside the app');
    }
    expect(window.location.pathname).toBe('/safe');
  });
});
