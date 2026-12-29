/**
 * Migration Map View
 *
 * Map showing ancestors plotted geographically with
 * lineage-colored markers and parent-child migration lines.
 *
 * Features:
 * - OpenStreetMap tiles (light) / CartoDB dark tiles
 * - Lineage-colored markers (paternal=blue, maternal=red)
 * - Parent-child migration polylines
 * - Time range slider filtering by birth year
 * - Layer controls for paternal/maternal toggle
 * - Auto-fit bounds on load
 * - Click popup with person details
 */

import { useEffect, useState, useMemo, useCallback } from 'react';
import type { MapPerson, MapData } from '@fsf/shared';
import { GeocodeProgressBar } from '../../map/GeocodeProgressBar';
import { SlippyMap } from '../../map/SlippyMap';
import { Link } from '../../../lib/router';
import { getPersonColor, buildMigrationLines, calculateBounds } from '../../map/mapUtils';

interface MigrationMapViewProps {
  mapData: MapData | null;
  dbId: string;
  loading: boolean;
  onReload: () => void;
}

const DARK_TILES = {
  url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  attribution: <>© <a href="https://www.openstreetmap.org/copyright">OSM</a> © <a href="https://carto.com/">CARTO</a></>,
};
const LIGHT_TILES = {
  url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: <>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a></>,
};

function PersonPopupContent({ person, dbId }: { person: MapPerson; dbId: string }) {
  const genderIcon = person.gender === 'male' ? '\u2642' : person.gender === 'female' ? '\u2640' : '';
  const lineageLabel = person.lineage === 'paternal' ? 'Paternal' : person.lineage === 'maternal' ? 'Maternal' : '';

  return (
    <div>
      {person.photoUrl && (
        <img
          src={person.photoUrl}
          alt={person.name}
          style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover', marginRight: 8, float: 'left' }}
        />
      )}
      <div>
        <Link
          to={`/person/${encodeURIComponent(dbId)}/${encodeURIComponent(person.id)}`}
          style={{ color: '#4A90D9', fontWeight: 600, fontSize: 14, textDecoration: 'none' }}
        >
          {person.name}{person.isFavorite && ' \u2B50'}
        </Link>
        <div className="mt-0.5 text-xs text-app-text-muted">
          {genderIcon} {person.lifespan}
          {lineageLabel && ` \u00B7 ${lineageLabel}`}
          {person.generation > 0 && ` \u00B7 Gen ${person.generation}`}
        </div>
        {(person.birthPlace || person.deathPlace) && (
          <div className="mt-1 text-[11px] text-app-text-muted">
            {person.birthPlace && <div>Born: {person.birthPlace}</div>}
            {person.deathPlace && <div>Died: {person.deathPlace}</div>}
          </div>
        )}
      </div>
      <div style={{ clear: 'both' }} />
    </div>
  );
}

export function MigrationMapView({ mapData, dbId, loading, onReload }: MigrationMapViewProps) {
  const [timeRange, setTimeRange] = useState<[number, number]>([0, 2100]);
  const [showPaternal, setShowPaternal] = useState(true);
  const [showMaternal, setShowMaternal] = useState(true);
  const [isDarkTheme, setIsDarkTheme] = useState(true);

  // Calculate year range from data
  const yearRange = useMemo(() => {
    if (!mapData) return { min: 0, max: 2100 };
    let min = Infinity;
    let max = -Infinity;
    for (const p of mapData.persons) {
      if (p.birthYear) {
        min = Math.min(min, p.birthYear);
        max = Math.max(max, p.birthYear);
      }
    }
    if (!isFinite(min)) return { min: 0, max: 2100 };
    // Round to nearest 50
    return { min: Math.floor(min / 50) * 50, max: Math.ceil(max / 50) * 50 };
  }, [mapData]);

  // Initialize time range when data loads
  useEffect(() => {
    setTimeRange([yearRange.min, yearRange.max]);
  }, [yearRange.min, yearRange.max]);

  // Filter persons by time range and lineage visibility
  const filteredPersons = useMemo(() => {
    if (!mapData) return [];
    return mapData.persons.filter(p => {
      // Lineage filter
      if (p.lineage === 'paternal' && !showPaternal) return false;
      if (p.lineage === 'maternal' && !showMaternal) return false;

      // Time filter (only filter if person has a birth year)
      if (p.birthYear && (p.birthYear < timeRange[0] || p.birthYear > timeRange[1])) return false;

      // Must have at least one geocoded coordinate
      return p.birthCoords || p.deathCoords;
    });
  }, [mapData, showPaternal, showMaternal, timeRange]);

  const points = useMemo(() => filteredPersons.flatMap(person => {
    const coords = person.birthCoords ?? person.deathCoords;
    return coords ? [{
      ...coords,
      id: person.id,
      label: person.name,
      diameter: person.generation === 0 ? 16 : Math.max(8, 14 - person.generation),
      color: getPersonColor(person),
      favorite: person.isFavorite,
      person,
    }] : [];
  }), [filteredPersons]);
  const migrationLines = useMemo(() => buildMigrationLines(filteredPersons), [filteredPersons]);
  const bounds = useMemo(() => calculateBounds(filteredPersons), [filteredPersons]);

  const handleTimeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value);
    const isMin = e.target.dataset.range === 'min';
    setTimeRange(prev => isMin
      ? [value, Math.max(value, prev[1])]
      : [Math.min(prev[0], value), value]
    );
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-app-male border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-app-text-muted">Loading map data...</p>
        </div>
      </div>
    );
  }

  // Empty state - based on total data (not filtered) to avoid showing empty state from filters
  const totalWithCoords = mapData ? mapData.persons.filter(p => p.birthCoords || p.deathCoords).length : 0;
  if (!mapData || totalWithCoords === 0) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center max-w-md px-4">
          <div className="text-4xl mb-4">{'\u{1F5FA}'}</div>
          <h3 className="text-lg font-semibold text-app-text mb-2">No Map Data Available</h3>
          <p className="text-app-text-muted text-sm mb-4">
            Place data needs to be geocoded before it can be plotted on the map.
            Resolve place names below to add them to the map.
          </p>
          {mapData && (
            <GeocodeProgressBar
              ungeocoded={mapData.ungeocoded}
              notFoundPlaces={mapData.notFoundPlaces}
              geocodeStats={mapData.geocodeStats}
              dbId={dbId}
              onComplete={onReload}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Geocode banner if there are ungeocoded places */}
      {(mapData.ungeocoded.length > 0 || mapData.notFoundPlaces.length > 0) && (
        <GeocodeProgressBar
          ungeocoded={mapData.ungeocoded}
          notFoundPlaces={mapData.notFoundPlaces}
          geocodeStats={mapData.geocodeStats}
          dbId={dbId}
          onComplete={onReload}
        />
      )}

      {/* Controls bar */}
      <div className="flex flex-wrap items-center gap-3 px-3 py-2 bg-app-card border-b border-app-border text-sm">
        {/* Lineage toggles */}
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={showPaternal}
              onChange={(e) => setShowPaternal(e.target.checked)}
              className="accent-blue-500"
            />
            <span className="text-blue-400">Paternal</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={showMaternal}
              onChange={(e) => setShowMaternal(e.target.checked)}
              className="accent-red-500"
            />
            <span className="text-red-400">Maternal</span>
          </label>
        </div>

        {/* Divider */}
        <div className="w-px h-4 bg-app-border" />

        {/* Time range slider */}
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <span className="text-app-text-muted whitespace-nowrap">{timeRange[0]}</span>
          <input
            type="range"
            aria-label="Migration map birth year from"
            data-range="min"
            min={yearRange.min}
            max={yearRange.max}
            value={timeRange[0]}
            onChange={handleTimeChange}
            className="flex-1 h-1 accent-blue-500"
          />
          <input
            type="range"
            aria-label="Migration map birth year to"
            data-range="max"
            min={yearRange.min}
            max={yearRange.max}
            value={timeRange[1]}
            onChange={handleTimeChange}
            className="flex-1 h-1 accent-red-500"
          />
          <span className="text-app-text-muted whitespace-nowrap">{timeRange[1]}</span>
        </div>

        {/* Divider */}
        <div className="w-px h-4 bg-app-border" />

        {/* Theme toggle */}
        <button
          onClick={() => setIsDarkTheme(!isDarkTheme)}
          className="px-2 py-1 rounded text-xs bg-app-bg border border-app-border hover:bg-app-hover"
          title={isDarkTheme ? 'Switch to light map' : 'Switch to dark map'}
        >
          {isDarkTheme ? '\u{2600}' : '\u{1F319}'}
        </button>

        {/* Stats */}
        <span className="text-app-text-muted text-xs">
          {points.length} ancestors plotted
        </span>
      </div>

      {/* Map */}
      <div className="min-h-0 flex-1">
        <SlippyMap
          tiles={isDarkTheme ? DARK_TILES : LIGHT_TILES}
          points={points}
          lines={migrationLines}
          fitTo={bounds}
          renderPopup={({ person }) => <PersonPopupContent person={person} dbId={dbId} />}
        />
      </div>
    </div>
  );
}
