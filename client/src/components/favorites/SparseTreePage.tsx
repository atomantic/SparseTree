import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useParams, useSearchParams, Link } from '../../lib/router';
import { Network, Star, User, Download, Loader2, ZoomIn, ZoomOut, Maximize2, Skull } from '../../lib/icons';
import type { SparseTreeResult, SparseTreeNode, SparseTreeSource, DatabaseInfo } from '@fsf/shared';
import { api } from '../../services/api';
import { usePanZoom, type PanZoom } from '../../lib/usePanZoom';
import { SparseTreeDrawing } from './SparseTreeDrawing';

const MIN_ZOOM = 0.1;

function SparseTreeCanvas({ root, svgRef, onSelect }: {
  root: SparseTreeNode;
  svgRef: RefObject<SVGSVGElement | null>;
  onSelect: (person: SparseTreeNode) => void;
}) {
  const groupRef = useRef<SVGGElement>(null);
  const [view, setView] = useState<PanZoom>({ x: 0, y: 0, k: 1 });
  const { moveTo, zoomBy } = usePanZoom(svgRef, { min: MIN_ZOOM, max: 4, onChange: setView });

  const centerTree = useCallback((duration: number) => {
    const svg = svgRef.current;
    const bounds = groupRef.current?.getBBox?.();
    if (!svg || !bounds || !svg.clientWidth || !svg.clientHeight) return;

    const { clientWidth: width, clientHeight: height } = svg;
    const fit = 0.9 / Math.max(bounds.width / width, bounds.height / height);
    const k = Math.max(MIN_ZOOM, Math.min(0.8, fit));
    moveTo({
      x: width / 2 - k * (bounds.x + bounds.width / 2),
      y: height / 2 - k * (bounds.y + bounds.height / 2),
      k,
    }, duration);
  }, [moveTo, svgRef]);

  useLayoutEffect(() => {
    centerTree(0);
  }, [centerTree, root]);

  return (
    <div className="flex-1 bg-app-card rounded-lg border border-app-border overflow-hidden relative min-h-[400px] sm:min-h-0">
      <svg ref={svgRef} className="w-full h-full" style={{ minHeight: '400px' }}>
        <g ref={groupRef} transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          <SparseTreeDrawing root={root} onSelect={onSelect} />
        </g>
      </svg>

      <div className="absolute bottom-4 right-4 flex flex-col gap-1">
        <button
          onClick={() => zoomBy(1.3)}
          className="p-2 min-h-[40px] min-w-[40px] bg-app-bg border border-app-border rounded hover:bg-app-border flex items-center justify-center"
          title="Zoom in"
        >
          <ZoomIn size={18} className="text-app-text-secondary" />
        </button>
        <button
          onClick={() => zoomBy(0.7)}
          className="p-2 min-h-[40px] min-w-[40px] bg-app-bg border border-app-border rounded hover:bg-app-border flex items-center justify-center"
          title="Zoom out"
        >
          <ZoomOut size={18} className="text-app-text-secondary" />
        </button>
        <button
          onClick={() => centerTree(250)}
          className="p-2 min-h-[40px] min-w-[40px] bg-app-bg border border-app-border rounded hover:bg-app-border flex items-center justify-center"
          title="Reset view"
        >
          <Maximize2 size={18} className="text-app-text-secondary" />
        </button>
      </div>
    </div>
  );
}


export function SparseTreePage() {
  const { dbId } = useParams<{ dbId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const source: SparseTreeSource =
    searchParams.get('source') === 'unusual-deaths' ? 'unusual-deaths' : 'favorites';
  const [treeData, setTreeData] = useState<SparseTreeResult | null>(null);
  const [database, setDatabase] = useState<DatabaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<SparseTreeNode | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Load tree data and database info
  useEffect(() => {
    if (!dbId) return;

    setLoading(true);
    setError(null);

    Promise.all([
      api.getSparseTree(dbId, source),
      api.getDatabase(dbId),
    ])
      .then(([tree, db]) => {
        setTreeData(tree);
        setDatabase(db);
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, [dbId, source]);

  const handleExportSvg = () => {
    if (!svgRef.current) return;

    const svgClone = svgRef.current.cloneNode(true) as SVGSVGElement;
    svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    // Keep the exported image independent of the app theme and controls.
    svgClone.querySelectorAll('[data-tree-card-control]').forEach(control => control.remove());
    const computedStyle = getComputedStyle(document.documentElement);
    const resolveColor = (property: string, fallback: string) => computedStyle.getPropertyValue(property).trim() || fallback;
    for (const element of svgClone.querySelectorAll('[fill], [stroke], [style]')) {
      for (const attribute of ['fill', 'stroke', 'style']) {
        const value = element.getAttribute(attribute);
        if (!value?.includes('var(')) continue;
        element.setAttribute(attribute, value.replace(/var\((--[\w-]+),\s*(#[0-9a-f]+)\)/gi,
          (_match, property, fallback) => resolveColor(property, fallback)));
      }
    }
    const borderColor = resolveColor('--color-app-border', '#2a2a2a');

    // Add styles inline
    const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleEl.textContent = `
      .link { fill: none; stroke: ${borderColor}; stroke-width: 2; }
      text { font-family: system-ui, -apple-system, sans-serif; }
    `;
    svgClone.insertBefore(styleEl, svgClone.firstChild);

    const svgData = new XMLSerializer().serializeToString(svgClone);
    const blob = new Blob([svgData], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `sparse-tree-${dbId}.svg`;
    a.click();

    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 size={32} className="animate-spin text-app-accent" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-16">
        <p className="text-app-error mb-4">Error: {error}</p>
        <Link
          to="/favorites"
          className="text-app-accent hover:underline"
        >
          Back to Favorites
        </Link>
      </div>
    );
  }

  if (!treeData || treeData.totalFavorites === 0) {
    return (
      <div className="text-center py-16">
        <Network size={48} className="mx-auto text-app-text-subtle mb-4" />
        <h3 className="text-lg font-medium text-app-text-muted mb-2">
          No favorites in this database
        </h3>
        <p className="text-app-text-subtle mb-4">
          Mark some ancestors as favorites to see them in a sparse tree
        </p>
        <Link
          to={`/search/${dbId}`}
          className="text-app-accent hover:underline"
        >
          Search the database
        </Link>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="flex items-center gap-3 min-w-0">
          {source === 'unusual-deaths' ? (
            <Skull size={24} className="text-app-accent flex-shrink-0 sm:w-7 sm:h-7" />
          ) : (
            <Network size={24} className="text-app-accent flex-shrink-0 sm:w-7 sm:h-7" />
          )}
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-app-text">
              {source === 'unusual-deaths' ? 'Unusual Death Tree' : 'Sparse Tree'}
            </h1>
            <p className="text-xs sm:text-sm text-app-text-muted truncate">
              {database?.rootName || dbId} - {treeData.totalFavorites}{' '}
              {source === 'unusual-deaths' ? 'unusual deaths' : 'favorites'},{' '}
              {treeData.maxGeneration} gen
            </p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <div className="flex rounded border border-app-border overflow-hidden">
            <button
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.delete('source');
                setSearchParams(next);
              }}
              className={`px-3 py-2 min-h-[40px] text-sm flex items-center gap-1 ${
                source === 'favorites'
                  ? 'bg-app-accent text-white'
                  : 'bg-app-bg text-app-text-muted hover:bg-app-hover'
              }`}
            >
              <Star size={14} /> Favorites
            </button>
            <button
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.set('source', 'unusual-deaths');
                setSearchParams(next);
              }}
              className={`px-3 py-2 min-h-[40px] text-sm flex items-center gap-1 ${
                source === 'unusual-deaths'
                  ? 'bg-app-accent text-white'
                  : 'bg-app-bg text-app-text-muted hover:bg-app-hover'
              }`}
            >
              <Skull size={14} /> Unusual deaths
            </button>
          </div>
          <Link
            to="/favorites"
            className="flex-1 sm:flex-initial px-3 py-2 min-h-[40px] flex items-center justify-center bg-app-border text-app-text-secondary rounded hover:bg-app-hover text-sm"
          >
            All Favorites
          </Link>
          <Link
            to={`/favorites/sparse-tree/${dbId}/map`}
            className="flex-1 sm:flex-initial px-3 py-2 min-h-[40px] flex items-center justify-center bg-app-border text-app-text-secondary rounded hover:bg-app-hover text-sm"
          >
            {'\u{1F5FA}'} Map
          </Link>
          <button
            onClick={handleExportSvg}
            className="flex-1 sm:flex-initial px-3 py-2 min-h-[40px] bg-app-border text-app-text-secondary rounded hover:bg-app-hover text-sm flex items-center justify-center gap-1"
          >
            <Download size={14} />
            <span className="hidden sm:inline">Export</span> SVG
          </button>
        </div>
      </div>

      {/* Tree visualization */}
      <div className="flex-1 flex flex-col sm:flex-row gap-4 min-h-0">
        <SparseTreeCanvas root={treeData.root} svgRef={svgRef} onSelect={setSelectedNode} />

        {/* Selected node panel */}
        {selectedNode && (
          <div className="w-full sm:w-80 bg-app-card rounded-lg border border-app-border p-4 flex-shrink-0 max-h-[50vh] sm:max-h-none overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-app-text flex items-center gap-2">
                {selectedNode.isFavorite && (
                  <Star size={16} className="text-yellow-400 fill-current" />
                )}
                {selectedNode.name}
              </h3>
              <button
                onClick={() => setSelectedNode(null)}
                className="text-app-text-muted hover:text-app-text"
              >
                ×
              </button>
            </div>

            {/* Photo */}
            {selectedNode.photoUrl ? (
              <img
                src={selectedNode.photoUrl}
                alt={selectedNode.name}
                className="w-full h-48 object-cover rounded-lg mb-4"
              />
            ) : (
              <div className="w-full h-48 bg-app-bg rounded-lg flex items-center justify-center mb-4">
                <User size={48} className="text-app-text-subtle" />
              </div>
            )}

            <p className="text-app-text-muted mb-2">{selectedNode.lifespan}</p>
            <p className="text-sm text-app-text-subtle mb-4">
              Generation {selectedNode.generationFromRoot} from root
            </p>

            {/* Why interesting */}
            {selectedNode.whyInteresting && (
              <div className="mb-4">
                <h4 className="text-sm font-medium text-app-text-secondary mb-1">Why Interesting</h4>
                <p className="text-sm text-app-text-muted">{selectedNode.whyInteresting}</p>
              </div>
            )}

            {/* Tags */}
            {selectedNode.tags && selectedNode.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-4">
                {selectedNode.tags.map(tag => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 bg-app-accent/20 text-app-accent rounded text-xs"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {/* Link to person detail */}
            <Link
              to={`/person/${dbId}/${selectedNode.id}`}
              className="block w-full py-2 bg-app-accent text-white text-center rounded hover:bg-app-accent-hover transition-colors"
            >
              View Details
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
