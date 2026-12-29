import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SidebarProvider } from '../context/SidebarContext';
import { ThemeProvider } from '../context/ThemeContext';

const rootPerson = {
  id: 'P1', canonicalId: 'P1', personId: 'P1', name: 'Test Root',
  gender: 'male', living: false, lifespan: '1850–1920',
  birth: { date: '1850', place: 'Testville' },
  parents: ['P2'], children: [], spouses: [], hasMoreAncestors: false,
};
const father = {
  ...rootPerson, id: 'P2', canonicalId: 'P2', personId: 'P2',
  name: 'Test Father', parents: [], children: ['P1'],
};
const database = { id: 'db', rootId: 'P1', rootName: 'Test Root', personCount: 2, filename: 'test.json' };
const searchResults = { results: [rootPerson, father], total: 2, page: 1, limit: 50, totalPages: 1 };
const favorite = {
  personId: 'P2', name: 'Test Father', lifespan: father.lifespan, databases: ['db'],
  favorite: { isFavorite: true, whyInteresting: 'Test note', addedAt: '2026-01-01', tags: ['royalty'] },
};
const sparseRoot = {
  id: 'P1', name: 'Test Root', lifespan: rootPerson.lifespan, generationFromRoot: 0,
  isFavorite: false, nodeType: 'person',
  children: [{
    id: 'P2', name: 'Test Father', lifespan: father.lifespan, generationFromRoot: 1,
    isFavorite: true, nodeType: 'person',
  }],
};

const favorites = { favorites: [favorite], total: 1, page: 1, limit: 50, totalPages: 1, allTags: [] };
const mapData = {
  persons: [], ungeocoded: [], notFoundPlaces: [],
  geocodeStats: { resolved: 0, pending: 0, notFound: 0, error: 0, total: 0 },
};
const browserConfig = { cdpPort: 9920, sharedCdpPorts: [], preferSharedBrowser: false, autoConnect: false };

const responses: Record<string, unknown> = {
  '/databases': [database],
  '/databases/db': database,
  '/databases/db/on-this-day': [],
  '/browser/config': browserConfig,
  '/browser/status': {
    connected: false, cdpUrl: 'http://localhost:9920', cdpPort: 9920, pageCount: 0, pages: [],
    familySearchLoggedIn: false, browserProcessRunning: false, autoConnect: false, browserSource: 'none',
  },
  '/indexer/status': { status: 'idle', jobId: null },
  '/providers': { providers: [], activeProvider: null },
  '/runs': { runs: [], total: 0 },
  '/map/db/P1': mapData,
  '/map/db/sparse': mapData,
  '/databases/db/stats': {
    totalPersons: 2,
    gender: { male: 2, female: 0, unknown: 0 },
    completeness: { hasBirthDate: 2, hasBirthPlace: 2, hasDeathDate: 0, hasDeathPlace: 0, hasPhoto: 0 },
    providers: {},
    favorites: 1,
    generations: [{ generation: 0, count: 1 }, { generation: 1, count: 1 }],
    centuries: [{ century: 19, count: 2 }],
    surnames: [{ surname: 'Root', count: 1 }],
    lifespans: { overall: null, byGender: [], byCentury: [] },
    birthPlaces: [],
    birthCountries: [],
    occupations: [],
  },
  '/favorites/tags': { presetTags: ['royalty'], allTags: [] },
  '/favorites/sparse-tree/db': { root: sparseRoot, totalFavorites: 1, maxGeneration: 1 },
  '/favorites/db/db/P1': null,
  '/favorites': favorites,
  '/favorites/db/db': favorites,
  '/deaths/keywords': ['drowned'],
  '/deaths/P1': null,
  '/deaths': { items: [], total: 0, limit: 50, offset: 0 },
  '/test-runner/status': null,
  '/test-runner/reports': { codeCoverage: false },
  '/verify/db/next': null,
  '/verify/db/next?progress=true': { item: null, progress: [] },
  '/verify/db/decisions?decision=needs_research': [],
  '/sync/db/P1/multi-platform-compare': {
    personId: 'P1', canonicalId: 'P1', displayName: rootPerson.name, providers: [], fields: [],
    summary: { totalFields: 0, matchingFields: 0, differingFields: 0, missingOnProviders: {} },
    generatedAt: '2026-01-01T00:00:00Z',
  },
  '/persons/db/P1/claims': [],
  '/persons/db/P1/identities': { canonicalId: 'P1', identities: [] },
  '/scrape-providers': { providers: [] },
  '/augment/P1': null,
  '/persons/db/P1/family': { person: rootPerson, relatives: { P2: father }, photos: {} },
  '/persons/db/P1/overrides': { personOverrides: [], eventOverrides: [], claimOverrides: [] },
  '/persons/db/P1': rootPerson,
  '/persons/db': searchResults,
  '/search/db': searchResults,
  '/ancestry-tree/db/P1': {
    rootPerson,
    units: [{ id: 'P2', generation: 1, father, fatherUnits: [], motherUnits: [] }],
    generations: 2,
    maxGenerationLoaded: 2,
  },
  '/audit/db/config': { depthLimit: null },
  '/audit/db/counts': { openIssues: 0, acceptedIssues: 0, changes: 0 },
  '/audit/db/runs': [],
  '/audit/db/issues': [],
  '/audit/db/issue-overlay': { issues: {}, auditedPersonIds: [] },
  '/integrity/db/coverage': [],
  '/integrity/db/parents': [],
  '/ancestry-update/status': { running: false, operationId: null },
  '/ancestry-update/db/validate/P1': { valid: true, hasAncestryLink: false, personName: 'Test Root' },
};

const routes = [
  ['/', 'Dashboard'],
  ['/tree/db', 'Family Tree'],
  ['/tree/db/P1', 'Family Tree'],
  ...['fan', 'horizontal', 'vertical', 'columns', 'focus', 'map'].map(mode => [`/tree/db/P1/${mode}`, 'Family Tree']),
  ['/person/db/P1', 'Test Root'],
  ['/search/db', 'Search'],
  ['/path/db', 'Path Finder'],
  ['/indexer', 'Indexer'],
  ['/providers', 'AI Providers'],
  ['/providers/genealogy', 'Genealogy Providers'],
  ['/settings/browser', 'Browser Settings'],
  ['/settings/reports', 'Test Reports'],
  ['/tools/gedcom', 'GEDCOM'],
  ['/deaths', 'Deaths'],
  ['/favorites', 'Favorites'],
  ['/favorites/sparse-tree/db', 'Sparse Tree'],
  ['/favorites/sparse-tree/db/map', 'Sparse Tree Map'],
  ['/db/db/favorites', 'Database Favorites'],
  ['/db/db/stats', 'Tree Statistics'],
  ['/db/db/integrity', 'Data Integrity'],
  ['/db/db/integrity/parents', 'Data Integrity'],
  ['/verify/db', 'Verification Queue'],
  ['/db/db/audit', 'Tree Auditor'],
  ['/db/db/audit/issues', 'Tree Auditor'],
  ['/db/db/ancestry-update', 'Ancestry Update'],
];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('EventSource', class {
    addEventListener() {}
    removeEventListener() {}
    close() {}
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('application pages', () => {
  it.each(routes)('%s renders and sets its page title', async (path, title) => {
    const missingFixtures = new Set<string>();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const { pathname, search } = new URL(url, 'http://localhost');
      const path = pathname.replace(/^\/api/, '');
      const endpoint = Object.hasOwn(responses, path + search) ? path + search : path;
      if (!Object.hasOwn(responses, endpoint)) {
        missingFixtures.add(endpoint);
        return Response.json({ success: false, error: `Missing fixture for ${endpoint}` }, { status: 500 });
      }
      if (endpoint === '/providers' || endpoint === '/runs') return Response.json(responses[endpoint]);
      return Response.json({ success: true, data: responses[endpoint] });
    }));

    const errors: unknown[] = [];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container, {
      onUncaughtError: error => errors.push(error),
      onCaughtError: error => errors.push(error),
    });

    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={[path]}>
            <ThemeProvider>
              <SidebarProvider><App /></SidebarProvider>
            </ThemeProvider>
          </MemoryRouter>,
        );
      });
      // Flush the lazy page import and its initial effect-driven updates.
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(errors).toEqual([]);
      const page = container.querySelector('main');
      expect(page?.textContent?.trim()).toBeTruthy();
      expect(page?.textContent?.trim()).not.toBe('Loading...');
      expect([...missingFixtures]).toEqual([]);
      expect(document.title).toBe(`${title} – SparseTree`);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
