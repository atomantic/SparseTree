import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseInfo } from '@fsf/shared';
import { MemoryRouter } from '../../lib/router';
import { Sidebar, extractDbIdFromPath } from './Sidebar';

const { mockSidebar } = vi.hoisted(() => ({
  mockSidebar: {
    isCollapsed: false,
    isMobileOpen: false,
    expandedDatabases: new Set<string>(),
    databases: [] as DatabaseInfo[],
    toggleCollapsed: () => {},
    toggleMobile: () => {},
    closeMobile: () => {},
    toggleDatabaseExpanded: () => {},
    expandDatabase: () => {},
    refreshDatabases: async () => {},
  },
}));

vi.mock('../../context/SidebarContext', () => ({ useSidebar: () => mockSidebar }));
vi.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', toggleTheme: () => {}, setTheme: () => {} }) }));
vi.mock('../../services/api', () => ({ api: { getPhotoUrl: () => '' } }));

const family = { id: 'family', rootId: 'ABC', rootName: 'Ada', hasPhoto: false } as DatabaseInfo;

function renderSidebar(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><Sidebar /></MemoryRouter>);
}

function currentLinks() {
  return screen.getAllByRole('link').filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent);
}

afterEach(cleanup);

beforeEach(() => {
  Object.assign(mockSidebar, {
    isCollapsed: false,
    isMobileOpen: false,
    expandedDatabases: new Set(['family']),
    databases: [family],
  });
});

describe('extractDbIdFromPath', () => {
  it.each([
    '/tree/tree123',
    '/search/tree123',
    '/path/tree123',
    '/person/tree123/person456',
    '/favorites/sparse-tree/tree123',
    '/db/tree123/favorites',
    '/verify/tree123',
  ])('identifies the tree in %s', (path) => {
    expect(extractDbIdFromPath(path)).toBe('tree123');
  });

  it.each(['/', '/favorites', '/settings/browser', '/tree', '/db/'])(
    'does not identify a tree in %s', (path) => {
      expect(extractDbIdFromPath(path)).toBeNull();
    },
  );
});

describe('Sidebar navigation links', () => {
  it('links GEDCOM Tools and the database Statistics page', () => {
    renderSidebar('/');
    expect(screen.getByRole('link', { name: 'GEDCOM Tools' }).getAttribute('href')).toBe('/tools/gedcom');
    expect(screen.getByRole('link', { name: 'Statistics' }).getAttribute('href')).toBe('/db/family/stats');
  });

  it('highlights only the Statistics link on the database stats page', () => {
    renderSidebar('/db/family/stats');
    expect(currentLinks()).toEqual(['Statistics']);
    expect(screen.getByRole('button', { name: /Ada/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('highlights only the GEDCOM Tools link on the GEDCOM page', () => {
    renderSidebar('/tools/gedcom');
    expect(currentLinks()).toEqual(['GEDCOM Tools']);
  });

  it('renders the GEDCOM Tools icon link when the sidebar is collapsed', () => {
    mockSidebar.isCollapsed = true;
    renderSidebar('/');
    expect(screen.getByRole('link', { name: 'GEDCOM Tools' }).getAttribute('href')).toBe('/tools/gedcom');
  });

  it('renders both links in the mobile drawer', () => {
    mockSidebar.isMobileOpen = true;
    renderSidebar('/');
    expect(screen.getByRole('link', { name: 'GEDCOM Tools' }).getAttribute('href')).toBe('/tools/gedcom');
    expect(screen.getByRole('link', { name: 'Statistics' }).getAttribute('href')).toBe('/db/family/stats');
  });
});
