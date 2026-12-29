/**
 * Ancestry Tree View
 *
 * Main tree view component with multiple visualization modes:
 * - Fan: Radial chart with lineage colors (DEFAULT)
 * - Horizontal: Root left, ancestors right (Ancestry pedigree style)
 * - Vertical: Ancestors top, root middle (classic family tree)
 * - Columns: Horizontal generational columns (SparseTree unique)
 * - Focus: Single person navigator (SparseTree unique)
 *
 * Routes:
 * /tree/:dbId/:personId/fan        - Fan chart (default)
 * /tree/:dbId/:personId/horizontal - Horizontal pedigree
 * /tree/:dbId/:personId/vertical   - Vertical family view
 * /tree/:dbId/:personId/columns    - Generational columns
 * /tree/:dbId/:personId/focus      - Focus navigator
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, Link, useNavigate, Navigate } from '../../lib/router';
import { ChevronDown } from '../../lib/icons';
import type { AncestryFamilyUnit, AncestryTreeResult, ExpandAncestryRequest, MapData } from '@fsf/shared';
import { api } from '../../services/api';

// View components
import { FocusNavigatorView } from './views/FocusNavigatorView';
import { VerticalFamilyView } from './views/VerticalFamilyView';
import { GenerationalColumnsView } from './views/GenerationalColumnsView';
import { HorizontalPedigreeView } from './views/HorizontalPedigreeView';
import { FanChartView } from './views/FanChartView';
import { MigrationMapView } from './views/MigrationMapView';

// Supported view modes
export type ViewMode = 'fan' | 'horizontal' | 'vertical' | 'columns' | 'focus' | 'map';

const VIEW_MODES: { id: ViewMode; label: string; icon: string; description: string }[] = [
  { id: 'fan', label: 'Fan Chart', icon: '\u{1F3AF}', description: 'Radial pedigree with lineage colors' },
  { id: 'horizontal', label: 'Horizontal', icon: '\u{27A1}\u{FE0F}', description: 'Root left, ancestors right' },
  { id: 'vertical', label: 'Vertical', icon: '\u{2B06}\u{FE0F}', description: 'Classic family tree layout' },
  { id: 'columns', label: 'Columns', icon: '\u{1F4CA}', description: 'Generations in columns' },
  { id: 'focus', label: 'Focus', icon: '\u{1F50D}', description: 'Navigate one person at a time' },
  { id: 'map', label: 'Migration Map', icon: '\u{1F5FA}', description: 'Geographic migration patterns' },
];

const DEFAULT_VIEW: ViewMode = 'fan';

// Expansion responses number generations relative to the expanded person.
function getLoadedDepth(units: AncestryFamilyUnit[] = []): number {
  return units.reduce((depth, unit) => Math.max(
    depth,
    1 + getLoadedDepth(unit.fatherParentUnits),
    1 + getLoadedDepth(unit.motherParentUnits),
  ), 0);
}

export function AncestryTreeView() {
  const { dbId, personId, viewMode: urlViewMode } = useParams<{
    dbId: string;
    personId?: string;
    viewMode?: ViewMode;
  }>();
  // Give each tree and person its own loading and expansion state.
  return (
    <AncestryTreeRoute
      key={JSON.stringify([dbId, personId])}
      dbId={dbId}
      personId={personId}
      urlViewMode={urlViewMode}
    />
  );
}

function AncestryTreeRoute({ dbId, personId, urlViewMode }: {
  dbId?: string;
  personId?: string;
  urlViewMode?: ViewMode;
}) {
  const navigate = useNavigate();

  const [treeData, setTreeData] = useState<AncestryTreeResult | null>(null);
  const [databaseRootId, setDatabaseRootId] = useState<string | null>(null);
  const rootId = personId ?? databaseRootId;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandingNodes, setExpandingNodes] = useState<Set<string>>(new Set());
  const [isViewMenuOpen, setIsViewMenuOpen] = useState(false);
  const viewMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapReloadCount, setMapReloadCount] = useState(0);

  // Validate and normalize view mode
  const viewMode: ViewMode = urlViewMode && VIEW_MODES.find(m => m.id === urlViewMode)
    ? urlViewMode
    : DEFAULT_VIEW;

  // Get database info to find root if no personId provided
  useEffect(() => {
    if (personId || !dbId) return;

    let cancelled = false;
    api.getDatabase(dbId)
      .then(db => {
        if (!cancelled) setDatabaseRootId(db.rootId);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err.message);
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [dbId, personId]);

  // Load ancestry tree data (skip for map view which loads its own data)
  useEffect(() => {
    if (!dbId || !rootId || !urlViewMode) return;
    if (viewMode === 'map') {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    // Load more generations for views that benefit from deeper data
    const generations = viewMode === 'columns' ? 10 :
      viewMode === 'horizontal' ? 5 :
      viewMode === 'fan' ? 10 : 8;

    let cancelled = false;
    api.getAncestryTree(dbId, rootId, generations)
      .then(data => {
        if (!cancelled) setTreeData(data);
      })
      .catch(err => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [dbId, rootId, urlViewMode, viewMode]);

  // Load map data when map view is active
  useEffect(() => {
    if (!dbId || !rootId || viewMode !== 'map') return;

    let cancelled = false;
    setMapLoading(true);
    setError(null);
    api.getAncestryMapData(dbId, rootId, 8)
      .then(data => {
        if (!cancelled) setMapData(data);
      })
      .catch(err => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setMapLoading(false);
      });

    return () => { cancelled = true; };
  }, [dbId, rootId, viewMode, mapReloadCount]);

  // Handle expanding a node
  const handleExpand = useCallback(async (request: ExpandAncestryRequest, nodeId: string) => {
    const personId = request.fatherId ?? request.motherId;
    if (!dbId || !personId || expandingNodes.has(nodeId)) return;

    setExpandingNodes(prev => new Set(prev).add(nodeId));

    const expandedData = await api.expandAncestryGeneration(dbId, request, 2).catch(err => {
      console.error('Failed to expand:', err);
      return null;
    });

    setExpandingNodes(prev => {
      const next = new Set(prev);
      next.delete(nodeId);
      return next;
    });

    if (!expandedData || !treeData) return;

    setTreeData(prevData => {
      if (!prevData) return prevData;

      const newData = structuredClone(prevData);

      let attached = false;
      const updateUnits = (units: AncestryFamilyUnit[] | undefined) => {
        for (const unit of units ?? []) {
          if (unit.father?.id === personId && !unit.fatherParentUnits?.length) {
            unit.fatherParentUnits = [expandedData];
            unit.father.hasMoreAncestors = false;
            attached = true;
          } else {
            updateUnits(unit.fatherParentUnits);
          }

          if (unit.mother?.id === personId && !unit.motherParentUnits?.length) {
            unit.motherParentUnits = [expandedData];
            unit.mother.hasMoreAncestors = false;
            attached = true;
          } else {
            updateUnits(unit.motherParentUnits);
          }
        }
      };

      updateUnits(newData.parentUnits);
      if (!attached) return prevData;
      newData.maxGenerationLoaded = getLoadedDepth(newData.parentUnits);
      return newData;
    });
  }, [dbId, expandingNodes, treeData]);

  // Navigate to a different view mode
  const changeViewMode = (newMode: ViewMode) => {
    const basePath = `/tree/${dbId}${rootId ? `/${rootId}` : ''}`;
    navigate(`${basePath}/${newMode}`);
    setIsViewMenuOpen(false);
  };

  useEffect(() => {
    if (!isViewMenuOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        setIsViewMenuOpen(false);
        viewMenuButtonRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewMenuOpen]);

  // Redirect to default view if no view mode specified
  if (dbId && rootId && !urlViewMode) {
    return <Navigate to={`/tree/${dbId}/${rootId}/${DEFAULT_VIEW}`} replace />;
  }

  // Loading state
  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-app-male border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-app-text-muted">Loading ancestry tree...</p>
        </div>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <p className="text-app-error mb-4">Error: {error}</p>
          <Link to="/" className="px-4 py-2 bg-app-border text-app-text-secondary rounded hover:bg-app-hover">
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  // No data state (skip for map view which loads its own data)
  if (!treeData && viewMode !== 'map') {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-app-text-muted">No tree data available</p>
      </div>
    );
  }

  const currentMode = VIEW_MODES.find(m => m.id === viewMode) || VIEW_MODES[0];

  return (
    <div className="h-full flex flex-col">
      {/* Header with view switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 border-b border-app-border bg-app-card">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-app-text whitespace-nowrap">Ancestry Tree</h1>
          <span className="text-sm text-app-text-muted truncate">{treeData?.rootPerson?.name}</span>
        </div>

        {/* View mode dropdown and navigation */}
        <div className="flex items-center gap-2 sm:gap-4">
          <div className="relative flex-1 sm:flex-initial">
            <button
              ref={viewMenuButtonRef}
              onClick={() => setIsViewMenuOpen(!isViewMenuOpen)}
              aria-expanded={isViewMenuOpen}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg bg-app-bg border border-app-border hover:bg-app-hover transition-colors"
            >
              <span>{currentMode.icon}</span>
              <span className="text-sm text-app-text">{currentMode.label}</span>
              <ChevronDown className={`w-4 h-4 text-app-text-muted transition-transform ${isViewMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* Dropdown menu */}
            {isViewMenuOpen && (
              <>
                {/* Backdrop to close menu */}
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setIsViewMenuOpen(false)}
                />
                <div className="absolute top-full left-0 sm:left-auto sm:right-0 mt-1 w-64 max-w-[calc(100vw-2rem)] bg-app-card border border-app-border rounded-lg shadow-lg z-20 py-1">
                  {VIEW_MODES.map(mode => (
                    <button
                      key={mode.id}
                      onClick={() => changeViewMode(mode.id)}
                      aria-current={viewMode === mode.id ? 'page' : undefined}
                      className={`w-full px-4 py-3 min-h-[44px] text-left flex items-center gap-3 hover:bg-app-hover transition-colors ${
                        viewMode === mode.id ? 'bg-app-accent-subtle' : ''
                      }`}
                    >
                      <span className="text-lg">{mode.icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className={`text-sm ${viewMode === mode.id ? 'text-app-accent font-medium' : 'text-app-text'}`}>
                          {mode.label}
                        </div>
                        <div className="text-xs text-app-text-muted truncate">{mode.description}</div>
                      </div>
                      {viewMode === mode.id && (
                        <span className="text-app-accent text-sm">✓</span>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Navigation links */}
          <div className="flex gap-2">
            <Link to={`/search/${dbId}`} className="px-3 py-2 min-h-[40px] flex items-center justify-center bg-app-border text-app-text-secondary rounded hover:bg-app-hover text-sm">
              Search
            </Link>
            <Link to={`/path/${dbId}`} className="hidden sm:flex px-3 py-2 min-h-[40px] items-center justify-center bg-app-border text-app-text-secondary rounded hover:bg-app-hover text-sm">
              Find Path
            </Link>
          </div>
        </div>
      </div>

      {/* View content */}
      <div className="flex-1 overflow-hidden">
        {viewMode === 'fan' && treeData && (
          <FanChartView data={treeData} dbId={dbId!} />
        )}

        {viewMode === 'horizontal' && treeData && (
          <HorizontalPedigreeView
            data={treeData}
            dbId={dbId!}
            onExpand={handleExpand}
            expandingNodes={expandingNodes}
          />
        )}

        {viewMode === 'vertical' && treeData && (
          <VerticalFamilyView
            key={treeData.rootPerson.id}
            data={treeData}
            dbId={dbId!}
            onExpand={handleExpand}
            expandingNodes={expandingNodes}
          />
        )}

        {viewMode === 'columns' && treeData && (
          <GenerationalColumnsView
            data={treeData}
            dbId={dbId!}
            onExpand={handleExpand}
            expandingNodes={expandingNodes}
          />
        )}

        {viewMode === 'focus' && treeData && (
          <FocusNavigatorView data={treeData} dbId={dbId!} onExpand={handleExpand} />
        )}

        {viewMode === 'map' && (
          <MigrationMapView
            mapData={mapData}
            dbId={dbId!}
            loading={mapLoading || mapData === null}
            onReload={() => setMapReloadCount(count => count + 1)}
          />
        )}
      </div>
    </div>
  );
}
