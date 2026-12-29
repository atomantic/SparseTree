export interface LatLng {
  lat: number;
  lng: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export const TILE_SIZE = 256;
const MAX_LATITUDE = 85.0511287798;
const EARTH_CIRCUMFERENCE_METRES = 40_075_017;

export function project({ lat, lng }: LatLng, zoom: number): Point {
  const size = TILE_SIZE * 2 ** zoom;
  const latitude = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  const sin = Math.sin(latitude * Math.PI / 180);
  return {
    x: (lng + 180) / 360 * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

export function unproject({ x, y }: Point, zoom: number): LatLng {
  const size = TILE_SIZE * 2 ** zoom;
  return {
    lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI,
    lng: x / size * 360 - 180,
  };
}

export function boundsOf(points: readonly LatLng[]): Bounds | null {
  if (points.length === 0) return null;
  const [{ lat, lng }] = points;
  const bounds = { south: lat, west: lng, north: lat, east: lng };
  for (const point of points) {
    bounds.south = Math.min(bounds.south, point.lat);
    bounds.west = Math.min(bounds.west, point.lng);
    bounds.north = Math.max(bounds.north, point.lat);
    bounds.east = Math.max(bounds.east, point.lng);
  }
  return bounds;
}

/** A geographic box with the same distance convention as Leaflet's LatLng.toBounds. */
export function boundsAround({ lat, lng }: LatLng, metres: number): Bounds {
  const dLat = 180 * metres / EARTH_CIRCUMFERENCE_METRES;
  const dLng = dLat / Math.cos(lat * Math.PI / 180);
  return { south: lat - dLat, west: lng - dLng, north: lat + dLat, east: lng + dLng };
}

export function fitBounds(
  bounds: Bounds,
  width: number,
  height: number,
  { padding = 40, maxZoom = 8, minZoom = 0 } = {},
): { zoom: number; center: LatLng } {
  const nw = project({ lat: bounds.north, lng: bounds.west }, 0);
  const se = project({ lat: bounds.south, lng: bounds.east }, 0);
  const scale = Math.min(
    Math.max(1, width - 2 * padding) / (se.x - nw.x),
    Math.max(1, height - 2 * padding) / (se.y - nw.y),
  );
  const zoom = Math.max(minZoom, Math.min(maxZoom, Math.floor(Math.log2(scale) + 1e-9)));
  const center = unproject({ x: (nw.x + se.x) / 2, y: (nw.y + se.y) / 2 }, 0);
  return { zoom, center };
}
