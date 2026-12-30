import { useEffect, useLayoutEffect, useRef } from 'react';
import { Link, useLocation } from '../../lib/router';
import { Home, Download, Bot, GitBranch, Search, Route, ChevronLeft, ChevronRight, ChevronDown, X, Menu, Database, Star, Network, Sun, Moon, Monitor, FileBarChart, LayoutDashboard, ShieldCheck, RefreshCw, Scan, Skull, ClipboardCheck, BarChart3, FileText } from '../../lib/icons';
import { useSidebar } from '../../context/SidebarContext';
import { useTheme } from '../../context/ThemeContext';
import { api } from '../../services/api';
import type { DatabaseInfo } from '@fsf/shared';

interface NavItem {
  path: string;
  label: string;
  icon: React.ReactNode;
}

// Primary nav items (always visible at top)
const topNavItems: NavItem[] = [
  { path: '/', label: 'Dashboard', icon: <Home size={20} /> },
  { path: '/favorites', label: 'Favorites', icon: <Star size={20} /> },
  { path: '/deaths', label: 'Causes of Death', icon: <Skull size={20} /> },
  { path: '/indexer', label: 'Indexer', icon: <Download size={20} /> },
];

// Bottom nav items (settings/providers)
const bottomNavItems: NavItem[] = [
  { path: '/providers/genealogy', label: 'Genealogy Providers', icon: <Database size={20} /> },
  { path: '/providers', label: 'AI Providers', icon: <Bot size={20} /> },
  { path: '/settings/browser', label: 'Browser Settings', icon: <Monitor size={20} /> },
  { path: '/settings/reports', label: 'Test Reports', icon: <FileBarChart size={20} /> },
  { path: '/tools/gedcom', label: 'GEDCOM Tools', icon: <FileText size={20} /> },
];

// Database sub-pages
const getDatabaseSubPages = (dbId: string, rootId: string): NavItem[] => [
  { path: `/person/${dbId}/${rootId}`, label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
  { path: `/tree/${dbId}`, label: 'Tree View', icon: <GitBranch size={18} /> },
  { path: `/search/${dbId}`, label: 'Search', icon: <Search size={18} /> },
  { path: `/path/${dbId}`, label: 'Find Path', icon: <Route size={18} /> },
  { path: `/favorites/sparse-tree/${dbId}`, label: 'Sparse Tree', icon: <Network size={18} /> },
  { path: `/db/${dbId}/favorites`, label: 'Favorites', icon: <Star size={18} /> },
  { path: `/db/${dbId}/integrity`, label: 'Data Integrity', icon: <ShieldCheck size={18} /> },
  { path: `/verify/${dbId}`, label: 'Verification Queue', icon: <ClipboardCheck size={18} /> },
  { path: `/db/${dbId}/audit`, label: 'Tree Auditor', icon: <Scan size={18} /> },
  { path: `/db/${dbId}/stats`, label: 'Statistics', icon: <BarChart3 size={18} /> },
  { path: `/db/${dbId}/ancestry-update`, label: 'Ancestry Update', icon: <RefreshCw size={18} /> },
];

export function Sidebar() {
  const location = useLocation();
  const { isCollapsed, isMobileOpen, expandedDatabases, databases, toggleCollapsed, toggleMobile, closeMobile, toggleDatabaseExpanded, expandDatabase } = useSidebar();
  const { theme, toggleTheme } = useTheme();
  const openMenuButton = useRef<HTMLButtonElement>(null);
  const closeMenuButton = useRef<HTMLButtonElement>(null);
  const wasMobileOpen = useRef(false);

  useLayoutEffect(() => {
    if (isMobileOpen) {
      closeMenuButton.current?.focus();
    } else if (wasMobileOpen.current) {
      openMenuButton.current?.focus();
    }
    wasMobileOpen.current = isMobileOpen;
  }, [isMobileOpen]);

  useEffect(() => {
    if (!isMobileOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && closeMenuButton.current?.getClientRects().length) {
        event.preventDefault();
        closeMobile();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileOpen, closeMobile]);

  // Extract dbId from current path and auto-expand that database
  const currentDbId = extractDbIdFromPath(location.pathname);
  useEffect(() => {
    if (currentDbId) {
      expandDatabase(currentDbId);
    }
  }, [currentDbId, expandDatabase]);

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    // For /providers, only match exactly (not /providers/genealogy)
    if (path === '/providers') return location.pathname === '/providers';
    // For /favorites, only match exactly (not /favorites/sparse-tree or db-scoped)
    if (path === '/favorites') return location.pathname === '/favorites';
    return location.pathname.startsWith(path);
  };

  const navLinkClasses = (path: string, indent = false) => `
    flex items-center gap-3 py-2 min-h-[44px] rounded-lg transition-colors
    ${isActive(path)
      ? 'bg-app-accent text-white'
      : 'text-app-text-muted hover:bg-app-hover hover:text-app-text'
    }
    ${isCollapsed ? 'justify-center px-2' : 'px-3'}
    ${indent && !isCollapsed ? 'pl-6' : ''}
  `;

  const renderNavItem = (item: NavItem, indent = false) => (
    <Link
      key={item.path}
      to={item.path}
      className={navLinkClasses(item.path, indent)}
      onClick={closeMobile}
      title={isCollapsed ? item.label : undefined}
      aria-current={isActive(item.path) ? 'page' : undefined}
    >
      {item.icon}
      {!isCollapsed && <span className={indent ? 'text-sm' : ''}>{item.label}</span>}
    </Link>
  );

  const renderDatabaseItem = (db: DatabaseInfo) => {
    const isExpanded = expandedDatabases.has(db.id);
    const subPages = getDatabaseSubPages(db.id, db.rootId);
    const isDbActive = subPages.some(page => isActive(page.path));
    const displayName = db.rootName || db.id.replace('db-', '');

    // Render root person photo or fallback to database icon
    const renderIcon = () => {
      if (db.hasPhoto) {
        return (
          <img
            src={api.getPhotoUrl(db.rootId)}
            alt={displayName}
            className="w-6 h-6 min-w-6 rounded-full object-cover flex-shrink-0"
          />
        );
      }
      return <Database size={18} className="flex-shrink-0" />;
    };

    return (
      <div key={db.id}>
        <button
          onClick={() => toggleDatabaseExpanded(db.id)}
          className={`
            w-full min-w-0 flex items-center gap-2 py-2 min-h-[44px] rounded-lg transition-colors
            ${isDbActive
              ? 'text-app-text bg-app-hover'
              : 'text-app-text-muted hover:bg-app-hover hover:text-app-text'
            }
            ${isCollapsed ? 'justify-center px-2' : 'px-3'}
          `}
          title={isCollapsed ? displayName : undefined}
          aria-expanded={isExpanded}
        >
          {renderIcon()}
          {!isCollapsed && (
            <>
              <span className="flex-1 min-w-0 text-left truncate text-sm">{displayName}</span>
              <ChevronDown
                size={16}
                className={`flex-shrink-0 transition-transform ${isExpanded ? 'rotate-0' : '-rotate-90'}`}
              />
            </>
          )}
        </button>

        {/* Sub-pages (expanded view) */}
        {!isCollapsed && isExpanded && (
          <div className="ml-3 mt-1 space-y-0.5 border-l border-app-border pl-2">
            {subPages.map(item => renderNavItem(item, true))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile hamburger button - only show when sidebar is closed */}
      {!isMobileOpen && (
        <button
          ref={openMenuButton}
          onClick={toggleMobile}
          className="fixed top-3 left-3 z-50 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-app-card border border-app-border text-app-text md:hidden"
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>
      )}

      {/* Mobile overlay */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-app-overlay z-40 md:hidden"
          onClick={closeMobile}
        />
      )}

      {/* Hide on mobile after sliding out, but disable interaction as soon as it closes. */}
      <aside
        className={`
          fixed top-0 left-0 dynamic-viewport-height bg-app-card border-r border-app-border z-40
          duration-300 flex flex-col flex-shrink-0
          ${isCollapsed ? 'w-16' : 'w-64'}
          ${isMobileOpen ? 'translate-x-0 transition-[translate,width] md:transition-all' : '-translate-x-full invisible transition-all max-md:[interactivity:inert] md:visible'}
          md:translate-x-0 md:sticky
        `}
      >
        {/* Logo / Brand */}
        <div className={`p-4 border-b border-app-border flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'}`}>
          {!isCollapsed && (
            <Link to="/" className="text-lg font-bold text-app-text truncate" onClick={closeMobile}>
              SparseTree
            </Link>
          )}
          {/* Mobile close button - inside header */}
          <button
            ref={closeMenuButton}
            onClick={closeMobile}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-app-text-muted hover:bg-app-hover hover:text-app-text md:hidden"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
          {/* Desktop collapse button */}
          <button
            onClick={toggleCollapsed}
            className="p-1.5 rounded-lg text-app-text-muted hover:bg-app-hover hover:text-app-text hidden md:block"
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {isCollapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        </div>

        {/* Navigation */}
        <nav className={`flex-1 min-h-0 space-y-1 overflow-y-auto ${isCollapsed ? 'p-2' : 'p-3'}`}>
          {/* Top nav items */}
          {topNavItems.map(item => renderNavItem(item))}

          {/* Databases Section */}
          {databases.length > 0 && (
            <>
              <div className={`pt-4 pb-2 ${isCollapsed ? 'border-t border-app-border mt-4' : ''}`}>
                {!isCollapsed && (
                  <span className="px-3 text-xs font-semibold text-app-text-muted uppercase tracking-wider">
                    Databases
                  </span>
                )}
              </div>
              {databases.map(db => renderDatabaseItem(db))}
            </>
          )}

          {/* Separator before settings */}
          <div className={`pt-4 pb-2 ${isCollapsed ? 'border-t border-app-border mt-4' : ''}`}>
            {!isCollapsed && (
              <span className="px-3 text-xs font-semibold text-app-text-muted uppercase tracking-wider">
                Settings
              </span>
            )}
          </div>

          {/* Bottom nav items */}
          {bottomNavItems.map(item => renderNavItem(item))}
        </nav>

        {/* Theme Toggle */}
        <div className={`sidebar-footer ${isCollapsed ? 'sidebar-footer-collapsed' : ''} border-t border-app-border ${isCollapsed ? 'p-2 flex justify-center' : 'p-3'}`}>
          <button
            onClick={toggleTheme}
            className={`
              flex items-center gap-3 py-2 min-h-[44px] rounded-lg transition-colors w-full
              text-app-text-muted hover:bg-app-hover hover:text-app-text
              ${isCollapsed ? 'justify-center px-2' : 'px-3'}
            `}
            title={isCollapsed ? (theme === 'dark' ? 'Dark Mode (click for light)' : 'Light Mode (click for dark)') : undefined}
          >
            {theme === 'dark' ? <Moon size={20} /> : <Sun size={20} />}
            {!isCollapsed && <span>{theme === 'dark' ? 'Dark Mode' : 'Light Mode'}</span>}
          </button>
        </div>
      </aside>
    </>
  );
}

export function extractDbIdFromPath(pathname: string): string | null {
  const verification = /^\/verify\/([^/]+)/.exec(pathname);
  if (verification) return verification[1];
  // Match tree-scoped pages, whose first path parameter is the database ID.
  const patterns = [
    /^\/tree\/([^/]+)/,
    /^\/search\/([^/]+)/,
    /^\/path\/([^/]+)/,
    /^\/person\/([^/]+)/,
    /^\/favorites\/sparse-tree\/([^/]+)/,
    /^\/db\/([^/]+)/,
  ];

  for (const pattern of patterns) {
    const match = pathname.match(pattern);
    if (match) return match[1];
  }

  return null;
}
