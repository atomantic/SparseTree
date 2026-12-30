import {
  Children, createContext, isValidElement, startTransition, useCallback, useContext,
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ComponentProps, type MouseEvent, type ReactNode,
} from 'react';

type NavigationType = 'POP' | 'PUSH' | 'REPLACE';
type RouterLocation = Pick<URL, 'pathname' | 'search' | 'hash'>;
type NavigateOptions = { replace?: boolean };
type NavigateTo = (to: string, options?: NavigateOptions) => void;
type Params = Record<string, string>;

interface Navigation {
  location: RouterLocation;
  type: NavigationType;
}

interface RouteProps {
  path?: string;
  index?: boolean;
  element?: ReactNode;
  children?: ReactNode;
}

interface Branch {
  segments: string[];
  splat: boolean;
  elements: ReactNode[];
  score: number;
}

const RouterContext = createContext<(Navigation & { navigate: NavigateTo }) | null>(null);
const MatchContext = createContext<{ params: Params; outlet: ReactNode }>({ params: {}, outlet: null });
const MEMORY_ORIGIN = 'http://router.invalid';

function useRouter() {
  const router = useContext(RouterContext);
  if (!router) throw new Error('Router hooks and links must be rendered inside a router');
  return router;
}

function resolveAppUrl(to: string, origin: string, pathname: string) {
  // Allow absolute app paths and query or fragment updates to the current path.
  const isAppPath = to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\');
  if (!isAppPath && !to.startsWith('?') && !to.startsWith('#')) {
    throw new Error(`Refusing to navigate outside the app: ${to}`);
  }

  const url = new URL(to, origin + pathname);
  // URL parsing normalizes dot segments, backslashes and some whitespace.
  if (url.origin !== origin || url.pathname.startsWith('//')) {
    throw new Error(`Refusing to navigate outside the app: ${to}`);
  }
  const { pathname: resolvedPathname, search, hash } = url;
  return { pathname: resolvedPathname, search, hash };
}

function readBrowserNavigation(type: NavigationType): Navigation {
  const { pathname, search, hash } = window.location;
  return { location: { pathname, search, hash }, type };
}

export function BrowserRouter({ children }: { children: ReactNode }) {
  const [navigation, setNavigation] = useState(() => readBrowserNavigation('POP'));

  useLayoutEffect(() => {
    const onPop = () => {
      const next = readBrowserNavigation('POP');
      startTransition(() => setNavigation(next));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback<NavigateTo>((to, { replace = false } = {}) => {
    const path = locationPath(resolveAppUrl(to, window.location.origin, window.location.pathname));
    if (replace) window.history.replaceState(null, '', path);
    else window.history.pushState(null, '', path);
    const next = readBrowserNavigation(replace ? 'REPLACE' : 'PUSH');
    startTransition(() => setNavigation(next));
  }, []);

  const value = useMemo(() => ({ ...navigation, navigate }), [navigation, navigate]);
  return <RouterContext value={value}>{children}</RouterContext>;
}

export function MemoryRouter({ children, initialEntries = ['/'] }: { children: ReactNode; initialEntries?: string[] }) {
  const [navigation, setNavigation] = useState<Navigation>(() => ({
    location: resolveAppUrl(initialEntries.at(-1) ?? '/', MEMORY_ORIGIN, '/'),
    type: 'POP',
  }));
  const current = useRef(navigation.location);
  const navigate = useCallback<NavigateTo>((to, { replace = false } = {}) => {
    const location = resolveAppUrl(to, MEMORY_ORIGIN, current.current.pathname);
    current.current = location;
    setNavigation({ location, type: replace ? 'REPLACE' : 'PUSH' });
  }, []);

  const value = useMemo(() => ({ ...navigation, navigate }), [navigation, navigate]);
  return <RouterContext value={value}>{children}</RouterContext>;
}

export function Route(_props: RouteProps): null {
  throw new Error('<Route> must be rendered inside <Routes>');
}

function buildBranches(children: ReactNode, parentSegments: string[] = [], parents: ReactNode[] = []): Branch[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<RouteProps>(child) || child.type !== Route) return [];
    const { path, index, element, children: nested } = child.props;
    const segments = [...parentSegments, ...(path?.split('/').filter(Boolean) ?? [])];
    const elements = [...parents, element];
    if (nested) return buildBranches(nested, segments, elements);

    // A trailing `*` matches any remaining segments and scores 0, so it ranks below every other route.
    const splat = segments.at(-1) === '*';
    const fixed = splat ? segments.slice(0, -1) : segments;
    const score = fixed.reduce((sum, segment) => sum + (segment.startsWith(':') ? 4 : 11), index ? 2 : 0);
    return [{ segments: fixed, splat, elements, score }];
  });
}

function decodeSegments(pathname: string): string[] {
  const segments = pathname.replace(/^\/|\/+$/g, '').split('/');
  if (segments.length === 1 && segments[0] === '') return [];
  try {
    // Split before decoding so encoded slashes stay within the original segment.
    return segments.map(segment => decodeURIComponent(segment));
  } catch {
    return segments;
  }
}

function matchBranch(branches: Branch[], pathname: string) {
  const segments = decodeSegments(pathname);
  for (const branch of branches) {
    if (branch.splat ? segments.length < branch.segments.length : branch.segments.length !== segments.length) continue;
    const params: Params = {};
    const matches = branch.segments.every((pattern, i) => {
      const segment = segments[i];
      if (!pattern.startsWith(':')) return pattern.toLowerCase() === segment.toLowerCase();
      if (segment === '') return false;
      params[pattern.slice(1)] = segment.replaceAll('%2F', '/');
      return true;
    });
    if (matches) return { elements: branch.elements, params };
  }
  return null;
}

export function Routes({ children }: { children: ReactNode }) {
  const { location } = useRouter();
  const branches = useMemo(() => buildBranches(children).sort((a, b) => b.score - a.score), [children]);
  const match = matchBranch(branches, location.pathname);
  return match && match.elements.reduceRight<ReactNode>((outlet, element) => (
    <MatchContext value={{ params: match.params, outlet }}>{element ?? outlet}</MatchContext>
  ), null);
}

export const Outlet = () => useContext(MatchContext).outlet;
export const useLocation = () => useRouter().location;
export const useNavigationType = () => useRouter().type;
export const useNavigate = () => useRouter().navigate;
export const useParams = <T extends { [K in keyof T]?: string } = Params>() => (
  useContext(MatchContext).params as Readonly<Partial<T>>
);

export function useSearchParams() {
  const { location, navigate } = useRouter();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const setParams = useCallback((next: URLSearchParams | Record<string, string>, options?: NavigateOptions) => {
    navigate(`?${new URLSearchParams(next)}`, options);
  }, [navigate]);
  return [params, setParams] as const;
}

export function Navigate({ to, replace }: { to: string; replace?: boolean }) {
  const navigate = useNavigate();
  useEffect(() => navigate(to, { replace }), [navigate, to, replace]);
  return null;
}

function locationPath({ pathname, search, hash }: RouterLocation) {
  return pathname + search + hash;
}

export function Link({ to, onClick, target, ...rest }: Omit<ComponentProps<'a'>, 'href'> & { to: string }) {
  const { location, navigate } = useRouter();
  const href = locationPath(resolveAppUrl(to, MEMORY_ORIGIN, location.pathname));

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const modified = event.metaKey || event.altKey || event.ctrlKey || event.shiftKey;
    if (event.defaultPrevented || event.button !== 0 || modified || (target && target !== '_self')) return;
    event.preventDefault();
    navigate(href, { replace: href === locationPath(location) });
  };

  return <a {...rest} href={href} target={target} onClick={handleClick} />;
}
