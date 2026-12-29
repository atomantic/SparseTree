import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Star, Network, Loader2 } from '../../lib/icons';
import { api } from '../../services/api';
import type { FavoriteWithPerson, DatabaseInfo } from '@fsf/shared';
import { FavoriteCard, FavoritesEmptyState, FavoritesFilterBar, FavoritesPagination } from './FavoritesList';

export function FavoritesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [favorites, setFavorites] = useState<FavoriteWithPerson[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [databases, setDatabases] = useState<DatabaseInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Filters
  const searchQuery = searchParams.get('q') || '';
  const selectedTag = searchParams.get('tag') || '';
  const selectedDb = searchParams.get('db') || '';

  useEffect(() => {
    Promise.all([
      api.listFavorites(page, 50),
      api.listDatabases(),
    ])
      .then(([favoritesData, databasesData]) => {
        setFavorites(favoritesData.favorites);
        setTotal(favoritesData.total);
        setTotalPages(favoritesData.totalPages);
        setAllTags(favoritesData.allTags);
        setDatabases(databasesData);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [page]);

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

    // Database filter
    if (selectedDb && !fav.databases.includes(selectedDb)) {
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

  const hasFilters = searchQuery || selectedTag || selectedDb;

  // Get databases that have favorites
  const databasesWithFavorites = databases.filter(db =>
    favorites.some(fav => fav.databases.includes(db.id))
  );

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
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Star size={28} className="text-yellow-400 fill-current flex-shrink-0" />
          <h1 className="text-xl sm:text-2xl font-bold text-app-text">Favorites</h1>
          <span className="px-2 py-0.5 bg-app-border text-app-text-muted rounded text-sm">
            {total} total
          </span>
        </div>
      </div>

      <FavoritesFilterBar
        searchQuery={searchQuery}
        selectedTag={selectedTag}
        allTags={allTags}
        hasFilters={!!hasFilters}
        updateFilter={updateFilter}
        clearFilters={clearFilters}
        extraFilter={(
          <select aria-label="Filter favorites by database" value={selectedDb} onChange={e => updateFilter('db', e.target.value)} className="px-3 py-2 min-h-[40px] bg-app-bg border border-app-border rounded text-app-text focus:border-app-accent focus:outline-none appearance-none cursor-pointer">
            <option value="">All Databases</option>
            {databasesWithFavorites.map(db => <option key={db.id} value={db.id}>{db.rootName || db.id}</option>)}
          </select>
        )}
      />

      {/* Sparse Tree Links for databases with favorites */}
      {databasesWithFavorites.length > 0 && (
        <div className="bg-app-card border border-app-border rounded-lg p-3 sm:p-4">
          <h3 className="text-sm font-medium text-app-text-secondary mb-3">View Sparse Tree</h3>
          <div className="flex flex-wrap gap-2">
            {databasesWithFavorites.map(db => {
              const favCount = favorites.filter(f => f.databases.includes(db.id)).length;
              return (
                <Link
                  key={db.id}
                  to={`/favorites/sparse-tree/${db.id}`}
                  className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] bg-app-bg border border-app-border rounded hover:border-app-accent transition-colors"
                >
                  <Network size={16} className="text-app-accent" />
                  <span className="text-app-text text-sm">{db.rootName || db.id}</span>
                  <span className="px-1.5 py-0.5 bg-yellow-400/20 text-yellow-800 dark:text-yellow-400 rounded text-xs">
                    {favCount}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {filteredFavorites.length === 0 ? (
        <FavoritesEmptyState hasFilters={!!hasFilters} emptyTitle="No favorites yet" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {filteredFavorites.map(fav => <FavoriteCard key={fav.personId} favorite={fav} databases={databases} />)}
        </div>
      )}
      <FavoritesPagination page={page} totalPages={totalPages} setPage={setPage} />
    </div>
  );
}
