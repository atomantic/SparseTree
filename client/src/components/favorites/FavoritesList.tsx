import type { ReactNode } from 'react';
import { Link } from '../../lib/router';
import { Filter, Search, Star, User, X } from '../../lib/icons';
import type { DatabaseInfo, FavoriteWithPerson } from '@fsf/shared';

interface FavoriteCardProps {
  favorite: FavoriteWithPerson;
  databases?: DatabaseInfo[];
  dbId?: string;
}

export function FavoriteCard({ favorite, databases, dbId }: FavoriteCardProps) {
  const { personId, name, lifespan, photoUrl, favorite: favData } = favorite;
  const primaryDbId = dbId || favorite.databases[0];
  const personLink = primaryDbId ? `/person/${primaryDbId}/${personId}` : '#';

  return (
    <Link to={personLink} className="min-w-0 bg-app-card border border-app-border rounded-lg p-4 hover:border-app-accent transition-colors group">
      <div className="flex gap-4 min-w-0">
        <div className="flex-shrink-0">
          {photoUrl ? (
            <img src={photoUrl} alt={name} className="w-16 h-16 rounded-lg object-cover border border-app-border" />
          ) : (
            <div className="w-16 h-16 rounded-lg bg-app-bg border border-app-border flex items-center justify-center">
              <User size={24} className="text-app-text-subtle" />
            </div>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <Star size={14} className="text-yellow-400 fill-current flex-shrink-0" />
            <h3 className="text-app-text font-medium truncate group-hover:text-app-accent transition-colors">{name}</h3>
          </div>
          <p className="text-sm text-app-text-muted mb-2">{lifespan}</p>
          <p className="text-xs text-app-text-subtle line-clamp-2">{favData.whyInteresting}</p>
        </div>
      </div>
      {favData.tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-3">
          {favData.tags.map(tag => <span key={tag} className="px-2 py-0.5 bg-app-accent/10 text-app-accent rounded text-xs">{tag}</span>)}
        </div>
      )}
      {databases && favorite.databases.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {favorite.databases.map(id => {
            const database = databases.find(item => item.id === id);
            return <span key={id} className="px-2 py-0.5 bg-app-border text-app-text-subtle rounded text-xs">{database?.rootName || id}</span>;
          })}
        </div>
      )}
    </Link>
  );
}

interface FavoritesFilterBarProps {
  searchQuery: string;
  selectedTag: string;
  allTags: string[];
  hasFilters: boolean;
  updateFilter: (key: string, value: string) => void;
  clearFilters: () => void;
  extraFilter?: ReactNode;
}

export function FavoritesFilterBar({ searchQuery, selectedTag, allTags, hasFilters, updateFilter, clearFilters, extraFilter }: FavoritesFilterBarProps) {
  return (
    <div className="bg-app-card border border-app-border rounded-lg p-3 sm:p-4">
      <div className="flex flex-wrap gap-2 sm:gap-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-subtle" />
          <input type="text" aria-label="Search favorites" value={searchQuery} onChange={event => updateFilter('q', event.target.value)} placeholder="Search favorites..." className="w-full pl-9 pr-3 py-2 min-h-[40px] bg-app-bg border border-app-border rounded text-app-text placeholder-app-placeholder focus:border-app-accent focus:outline-none" />
        </div>
        {allTags.length > 0 && (
          <div className="relative">
            <Filter size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-subtle" />
            <select aria-label="Filter favorites by tag" value={selectedTag} onChange={event => updateFilter('tag', event.target.value)} className="pl-9 pr-8 py-2 min-h-[40px] bg-app-bg border border-app-border rounded text-app-text focus:border-app-accent focus:outline-none appearance-none cursor-pointer">
              <option value="">All Tags</option>
              {allTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
            </select>
          </div>
        )}
        {extraFilter}
        {hasFilters && <button onClick={clearFilters} className="flex items-center gap-1 px-3 py-2 min-h-[40px] text-app-text-muted hover:text-app-text transition-colors"><X size={16} />Clear</button>}
      </div>
    </div>
  );
}

interface FavoritesEmptyStateProps {
  hasFilters: boolean;
  emptyTitle: string;
  emptyAction?: ReactNode;
}

export function FavoritesEmptyState({ hasFilters, emptyTitle, emptyAction }: FavoritesEmptyStateProps) {
  return (
    <div className="text-center py-16">
      <Star size={48} className="mx-auto text-app-text-subtle mb-4" />
      <h3 className="text-lg font-medium text-app-text-muted mb-2">{hasFilters ? 'No favorites match your filters' : emptyTitle}</h3>
      <p className="text-app-text-subtle mb-4">{hasFilters ? 'Try adjusting your search or filters' : 'Mark people as favorites from their detail pages'}</p>
      {!hasFilters && emptyAction}
    </div>
  );
}

interface FavoritesPaginationProps {
  page: number;
  totalPages: number;
  setPage: (update: (page: number) => number) => void;
}

export function FavoritesPagination({ page, totalPages, setPage }: FavoritesPaginationProps) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex justify-center items-center gap-2">
      <button onClick={() => setPage(current => Math.max(1, current - 1))} disabled={page === 1} className="px-3 py-2 min-h-[40px] bg-app-border text-app-text-secondary rounded hover:bg-app-hover disabled:opacity-50 disabled:cursor-not-allowed">Previous</button>
      <span className="px-3 py-2 min-h-[40px] flex items-center text-app-text-muted text-sm whitespace-nowrap">Page {page} of {totalPages}</span>
      <button onClick={() => setPage(current => Math.min(totalPages, current + 1))} disabled={page === totalPages} className="px-3 py-2 min-h-[40px] bg-app-border text-app-text-secondary rounded hover:bg-app-hover disabled:opacity-50 disabled:cursor-not-allowed">Next</button>
    </div>
  );
}
