import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Star, Network, Loader2, Database, Sparkles } from '../../lib/icons';
import { api } from '../../services/api';
import type { FavoriteWithPerson, DatabaseInfo } from '@fsf/shared';
import { AiDiscoveryModal } from '../ai/AiDiscoveryModal';
import { FavoriteCard, FavoritesEmptyState, FavoritesFilterBar, FavoritesPagination } from './FavoritesList';

export function DatabaseFavoritesPage() {
  const { dbId } = useParams<{ dbId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [favorites, setFavorites] = useState<FavoriteWithPerson[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [database, setDatabase] = useState<DatabaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [showDiscoveryModal, setShowDiscoveryModal] = useState(false);

  // Filters
  const searchQuery = searchParams.get('q') || '';
  const selectedTag = searchParams.get('tag') || '';

  const loadFavorites = () => {
    if (!dbId) return;

    setLoading(true);
    Promise.all([
      api.listDbFavorites(dbId, page, 50),
      api.getDatabase(dbId),
    ])
      .then(([favoritesData, dbData]) => {
        setFavorites(favoritesData.favorites);
        setTotal(favoritesData.total);
        setTotalPages(favoritesData.totalPages);
        setAllTags(favoritesData.allTags);
        setDatabase(dbData);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadFavorites();
  }, [dbId, page]);

  // Apply filters
  const filteredFavorites = favorites.filter(fav => {
    // Search filter
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      const matchesName = fav.name.toLowerCase().includes(query);
      const matchesWhy = fav.favorite.whyInteresting.toLowerCase().includes(query);
      if (!matchesName && !matchesWhy) return false;
    }

    // Tag filter
    if (selectedTag && !fav.favorite.tags.includes(selectedTag)) {
      return false;
    }

    return true;
  });

  const updateFilter = (key: string, value: string) => {
    const newParams = new URLSearchParams(searchParams);
    if (value) {
      newParams.set(key, value);
    } else {
      newParams.delete(key);
    }
    setSearchParams(newParams);
  };

  const clearFilters = () => {
    setSearchParams({});
  };

  const hasFilters = searchQuery || selectedTag;

  if (!dbId) {
    return (
      <div className="text-center py-16 p-6">
        <p className="text-app-error">No database selected</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 p-6">
        <Loader2 size={32} className="animate-spin text-app-accent" />
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6 p-3 sm:p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Star size={28} className="text-yellow-400 fill-current flex-shrink-0" />
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-app-text">Favorites</h1>
            <div className="flex items-center gap-2 text-sm text-app-text-muted flex-wrap">
              <Database size={14} className="flex-shrink-0" />
              <span className="truncate">{database?.rootName || dbId}</span>
              <span className="text-app-text-subtle">•</span>
              <span>{total} favorites</span>
            </div>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={event => {
              event.currentTarget.focus();
              setShowDiscoveryModal(true);
            }}
            aria-haspopup="dialog"
            className="px-3 py-2 min-h-[40px] bg-purple-600 text-white rounded hover:bg-purple-700 text-sm flex items-center gap-1"
          >
            <Sparkles size={14} />
            AI Discovery
          </button>
          <Link
            to="/favorites"
            className="px-3 py-2 min-h-[40px] flex items-center bg-app-border text-app-text-secondary rounded hover:bg-app-hover text-sm"
          >
            All Favorites
          </Link>
          {total > 0 && (
            <Link
              to={`/favorites/sparse-tree/${dbId}`}
              className="px-3 py-2 min-h-[40px] bg-app-accent text-white rounded hover:bg-app-accent-hover text-sm flex items-center gap-1"
            >
              <Network size={14} />
              Sparse Tree
            </Link>
          )}
        </div>
      </div>

      <FavoritesFilterBar
        searchQuery={searchQuery}
        selectedTag={selectedTag}
        allTags={allTags}
        hasFilters={!!hasFilters}
        updateFilter={updateFilter}
        clearFilters={clearFilters}
      />

      {filteredFavorites.length === 0 ? (
        <FavoritesEmptyState
          hasFilters={!!hasFilters}
          emptyTitle="No favorites in this database"
          emptyAction={<Link to={`/search/${dbId}`} className="text-app-accent hover:underline">Search the database</Link>}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {filteredFavorites.map(fav => <FavoriteCard key={fav.personId} favorite={fav} dbId={dbId} />)}
        </div>
      )}
      <FavoritesPagination page={page} totalPages={totalPages} setPage={setPage} />

      {/* AI Discovery Modal */}
      {showDiscoveryModal && (
        <AiDiscoveryModal
          dbId={dbId}
          onClose={() => setShowDiscoveryModal(false)}
          onComplete={loadFavorites}
        />
      )}
    </div>
  );
}
