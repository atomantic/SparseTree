import { useId, useState, useMemo } from 'react';
import { useParams, Link } from '../../lib/router';
import { ChevronDown, ChevronUp, Sparkles, ArrowUpDown, ArrowUp, ArrowDown } from '../../lib/icons';
import type { PersonWithId, SearchParams } from '@fsf/shared';
import { api } from '../../services/api';
import { AiDiscoveryModal } from '../ai/AiDiscoveryModal';

type SearchFilters = Omit<SearchParams, 'page' | 'limit'>;

type SortField = 'name' | 'lifespan' | 'location' | 'occupation';
type SortDirection = 'asc' | 'desc';

function SortIcon({ field, activeField, direction }: { field: SortField; activeField: SortField | null; direction: SortDirection }) {
  if (activeField !== field) {
    return <ArrowUpDown size={14} className="text-app-text-muted opacity-50" />;
  }
  return direction === 'asc'
    ? <ArrowUp size={14} className="text-app-accent" />
    : <ArrowDown size={14} className="text-app-accent" />;
}

export function SearchPage() {
  const fieldId = useId();
  const { dbId } = useParams<{ dbId: string }>();
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const [occupation, setOccupation] = useState('');
  const [birthAfter, setBirthAfter] = useState('');
  const [birthBefore, setBirthBefore] = useState('');
  const [generationMin, setGenerationMin] = useState('');
  const [generationMax, setGenerationMax] = useState('');
  const [hasPhoto, setHasPhoto] = useState(false);
  const [hasBio, setHasBio] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [submittedFilters, setSubmittedFilters] = useState<SearchFilters | null>(null);
  const [results, setResults] = useState<PersonWithId[]>([]);
  const [ignoredFilters, setIgnoredFilters] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [retryFilters, setRetryFilters] = useState<SearchFilters | null>(null);
  const [retryPage, setRetryPage] = useState(1);
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  // Extract birth year from lifespan string (e.g., "1820-1890" -> 1820)
  const extractBirthYear = (lifespan: string | undefined): number => {
    if (!lifespan) return Infinity;
    const match = lifespan.match(/^(\d{4})/);
    return match ? parseInt(match[1], 10) : Infinity;
  };

  const sortedResults = useMemo(() => {
    if (!sortField) return results;

    return [...results].sort((a, b) => {
      let comparison = 0;

      switch (sortField) {
        case 'name':
          comparison = (a.name || '').localeCompare(b.name || '');
          break;
        case 'lifespan':
          comparison = extractBirthYear(a.lifespan) - extractBirthYear(b.lifespan);
          break;
        case 'location':
          comparison = (a.location || '').localeCompare(b.location || '');
          break;
        case 'occupation':
          comparison = (a.occupation || '').localeCompare(b.occupation || '');
          break;
      }

      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [results, sortField, sortDirection]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      // Toggle direction if same field
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      // New field, start with ascending
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const fetchPage = async (filters: SearchFilters, newPage: number) => {
    if (!dbId || loading) return;

    setLoading(true);
    setSearchError(null);
    setRetryFilters(null);
    setResults([]);
    setTotal(0);
    setIgnoredFilters([]);
    try {
      const result = await api.search(dbId, { ...filters, page: newPage, limit: 50 });
      setSubmittedFilters(filters);
      setPage(newPage);
      setResults(result.results);
      setTotal(result.total);
      setIgnoredFilters(result.ignoredFilters ?? []);
    } catch (error) {
      setSubmittedFilters(null);
      setRetryFilters(filters);
      setRetryPage(newPage);
      setSearchError(error instanceof Error ? error.message : String(error));
    }

    setLoading(false);
    setSearched(true);
  };

  const handleSearch = () => {
    void fetchPage({
      q: query || undefined,
      location: location || undefined,
      occupation: occupation || undefined,
      birthAfter: birthAfter || undefined,
      birthBefore: birthBefore || undefined,
      generationMin: generationMin ? parseInt(generationMin) : undefined,
      generationMax: generationMax ? parseInt(generationMax) : undefined,
      hasPhoto: hasPhoto || undefined,
      hasBio: hasBio || undefined
    }, 1);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSearch();
  };

  const hasActiveFilters = birthAfter || birthBefore || generationMin || generationMax || hasPhoto || hasBio;

  return (
    <div className="p-3 sm:p-4 md:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4 md:mb-6">
        <h1 className="text-xl sm:text-2xl font-bold text-app-text">Search</h1>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button
            onClick={event => {
              event.currentTarget.focus();
              setShowAiModal(true);
            }}
            aria-haspopup="dialog"
            className="flex items-center gap-2 px-3 py-2 min-h-[40px] text-sm bg-app-accent/10 text-app-accent border border-app-accent/30 rounded-md hover:bg-app-accent/20 transition-colors"
          >
            <Sparkles size={16} />
            AI Discovery
          </button>
          <Link
            to={`/tree/${dbId}`}
            className="px-3 py-2 min-h-[40px] flex items-center text-sm text-app-accent hover:underline"
          >
            Back to tree
          </Link>
        </div>
      </div>

      <div className="bg-app-card rounded-lg border border-app-border p-3 sm:p-4 mb-4 md:mb-6">
        {/* Main search row */}
        <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 md:grid-cols-4">
          <input
            type="text"
            aria-label="Search name, bio, or occupation"
            placeholder="Name, bio, or occupation..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            className="px-3 py-2 min-h-[40px] border border-app-border rounded-md bg-app-bg text-app-text"
            onKeyDown={handleKeyDown}
          />
          <input
            type="text"
            aria-label="Search location"
            placeholder="Location..."
            value={location}
            onChange={e => setLocation(e.target.value)}
            className="px-3 py-2 min-h-[40px] border border-app-border rounded-md bg-app-bg text-app-text"
            onKeyDown={handleKeyDown}
          />
          <input
            type="text"
            aria-label="Search occupation"
            placeholder="Occupation..."
            value={occupation}
            onChange={e => setOccupation(e.target.value)}
            className="px-3 py-2 min-h-[40px] border border-app-border rounded-md bg-app-bg text-app-text"
            onKeyDown={handleKeyDown}
          />
          <button
            onClick={handleSearch}
            disabled={loading}
            className="px-4 py-2 min-h-[40px] bg-app-accent text-white rounded-md hover:bg-app-accent-hover disabled:opacity-50"
          >
            {loading ? 'Searching...' : 'Search'}
          </button>
        </div>

        {/* Advanced filters toggle */}
        <button
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex items-center gap-1 mt-3 min-h-[40px] text-sm text-app-text-muted hover:text-app-text transition-colors"
        >
          {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          Advanced Filters
          {hasActiveFilters && <span className="ml-1 w-2 h-2 bg-app-accent rounded-full" />}
        </button>

        {/* Advanced filters panel */}
        {showAdvanced && (
          <div className="mt-4 pt-4 border-t border-app-border">
            <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Birth year range */}
              <div>
                <label htmlFor={`${fieldId}-birth-from`} className="block text-xs text-app-text-muted mb-1">Birth Year Range</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    id={`${fieldId}-birth-from`}
                    aria-label="Birth year from"
                    placeholder="From"
                    value={birthAfter}
                    onChange={e => setBirthAfter(e.target.value)}
                    className="w-full px-2 py-1.5 text-sm border border-app-border rounded bg-app-bg text-app-text"
                    onKeyDown={handleKeyDown}
                  />
                  <span className="text-app-text-muted">-</span>
                  <input
                    type="text"
                    aria-label="Birth year to"
                    placeholder="To"
                    value={birthBefore}
                    onChange={e => setBirthBefore(e.target.value)}
                    className="w-full px-2 py-1.5 text-sm border border-app-border rounded bg-app-bg text-app-text"
                    onKeyDown={handleKeyDown}
                  />
                </div>
              </div>

              {/* Generation range */}
              <div>
                <label htmlFor={`${fieldId}-generation-min`} className="block text-xs text-app-text-muted mb-1">Generations Away</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    id={`${fieldId}-generation-min`}
                    aria-label="Generations away minimum"
                    placeholder="Min"
                    min="0"
                    value={generationMin}
                    onChange={e => setGenerationMin(e.target.value)}
                    className="w-full px-2 py-1.5 text-sm border border-app-border rounded bg-app-bg text-app-text"
                    onKeyDown={handleKeyDown}
                  />
                  <span className="text-app-text-muted">-</span>
                  <input
                    type="number"
                    aria-label="Generations away maximum"
                    placeholder="Max"
                    min="0"
                    value={generationMax}
                    onChange={e => setGenerationMax(e.target.value)}
                    className="w-full px-2 py-1.5 text-sm border border-app-border rounded bg-app-bg text-app-text"
                    onKeyDown={handleKeyDown}
                  />
                </div>
              </div>

              {/* Checkboxes */}
              <div className="flex flex-col justify-center gap-2">
                <label className="flex items-center gap-2 text-sm text-app-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasPhoto}
                    onChange={e => setHasPhoto(e.target.checked)}
                    className="rounded border-app-border"
                  />
                  Has photo
                </label>
                <label className="flex items-center gap-2 text-sm text-app-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasBio}
                    onChange={e => setHasBio(e.target.checked)}
                    className="rounded border-app-border"
                  />
                  Has bio
                </label>
              </div>

              {/* Clear filters button */}
              <div className="flex items-end">
                {hasActiveFilters && (
                  <button
                    onClick={() => {
                      setBirthAfter('');
                      setBirthBefore('');
                      setGenerationMin('');
                      setGenerationMax('');
                      setHasPhoto(false);
                      setHasBio(false);
                    }}
                    className="text-sm text-app-text-muted hover:text-app-text underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {searched && searchError && retryFilters && (
        <div>
          <p className="text-app-text-muted mb-4" role="alert">
            Search failed: {searchError}
          </p>
          <button
            onClick={() => void fetchPage(retryFilters, retryPage)}
            disabled={loading}
            className="px-3 py-2 min-h-[40px] border border-app-border rounded text-app-text-secondary disabled:opacity-50 hover:bg-app-border"
          >
            Try again
          </button>
        </div>
      )}

      {searched && !loading && !searchError && (
        <div>
          <p className="text-app-text-muted mb-4">
            Found {total.toLocaleString()} results
          </p>

          {ignoredFilters.length > 0 && (
            <p className="text-app-text-muted mb-4" role="status">
              Not applied without PostgreSQL: {[...new Set(ignoredFilters.map(filter =>
                filter === 'hasPhoto' ? 'Has photo' : filter === 'generationsAway' ? 'Generations Away' : filter
              ))].join(', ')}.
            </p>
          )}

          {results.length > 0 ? (
            <div className="bg-app-card rounded-lg border border-app-border overflow-hidden">
              <div className="overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead className="bg-app-bg">
                  <tr>
                    <th
                      className="px-4 py-3 text-left text-sm font-medium text-app-text-secondary cursor-pointer hover:text-app-text select-none"
                      onClick={() => handleSort('name')}
                    >
                      <span className="flex items-center gap-1">
                        Name
                        <SortIcon field="name" activeField={sortField} direction={sortDirection} />
                      </span>
                    </th>
                    <th
                      className="px-4 py-3 text-left text-sm font-medium text-app-text-secondary cursor-pointer hover:text-app-text select-none"
                      onClick={() => handleSort('lifespan')}
                    >
                      <span className="flex items-center gap-1">
                        Lifespan
                        <SortIcon field="lifespan" activeField={sortField} direction={sortDirection} />
                      </span>
                    </th>
                    <th
                      className="px-4 py-3 text-left text-sm font-medium text-app-text-secondary cursor-pointer hover:text-app-text select-none"
                      onClick={() => handleSort('location')}
                    >
                      <span className="flex items-center gap-1">
                        Location
                        <SortIcon field="location" activeField={sortField} direction={sortDirection} />
                      </span>
                    </th>
                    <th
                      className="px-4 py-3 text-left text-sm font-medium text-app-text-secondary cursor-pointer hover:text-app-text select-none"
                      onClick={() => handleSort('occupation')}
                    >
                      <span className="flex items-center gap-1">
                        Occupation
                        <SortIcon field="occupation" activeField={sortField} direction={sortDirection} />
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-app-border">
                  {sortedResults.map(person => (
                    <tr key={person.id} className="hover:bg-app-border/50">
                      <td className="px-4 py-3">
                        <Link
                          to={`/person/${dbId}/${person.id}`}
                          className="text-app-accent hover:underline"
                        >
                          {person.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-app-text-muted">{person.lifespan}</td>
                      <td className="px-4 py-3 text-app-text-muted">{person.location || '-'}</td>
                      <td className="px-4 py-3 text-app-text-muted">{person.occupation || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          ) : (
            <p className="text-app-text-subtle text-center py-8">No results found</p>
          )}

          {submittedFilters && total > 50 && (
            <div className="flex justify-center items-center gap-2 mt-4">
              <button
                onClick={() => fetchPage(submittedFilters, page - 1)}
                disabled={page === 1 || loading}
                className="px-3 py-2 min-h-[40px] border border-app-border rounded text-app-text-secondary disabled:opacity-50 hover:bg-app-border"
              >
                Previous
              </button>
              <span className="px-3 py-2 min-h-[40px] flex items-center text-app-text-muted text-sm whitespace-nowrap">
                Page {page} of {Math.ceil(total / 50)}
              </span>
              <button
                onClick={() => fetchPage(submittedFilters, page + 1)}
                disabled={page >= Math.ceil(total / 50) || loading}
                className="px-3 py-2 min-h-[40px] border border-app-border rounded text-app-text-secondary disabled:opacity-50 hover:bg-app-border"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {/* AI Discovery Modal */}
      {showAiModal && dbId && (
        <AiDiscoveryModal
          dbId={dbId}
          onClose={() => setShowAiModal(false)}
          onComplete={() => {
            // Optionally refresh or navigate somewhere after adding favorites
          }}
        />
      )}
    </div>
  );
}
