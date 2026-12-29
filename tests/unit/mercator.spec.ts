import { describe, expect, it } from 'vitest';
import { boundsAround, boundsOf, fitBounds, project, unproject } from '../../client/src/lib/mercator';

const london = { lat: 51.5074, lng: -0.1278 };
const newYork = { lat: 40.7128, lng: -74.006 };

describe('Web Mercator', () => {
  it('matches Leaflet projection and clamps latitude to the world', () => {
    const pixel = project(london, 3);
    expect(pixel.x).toBeCloseTo(1023.27296, 8);
    expect(pixel.y).toBeCloseTo(681.0122703167862, 8);
    expect(unproject(pixel, 3).lat).toBeCloseTo(london.lat, 10);
    expect(unproject(pixel, 3).lng).toBeCloseTo(london.lng, 10);
    expect(project({ lat: 90, lng: -180 }, 0).y).toBeCloseTo(0, 8);
    expect(project({ lat: -90, lng: 180 }, 0).y).toBeCloseTo(256, 8);
  });

  it('matches Leaflet fitting at 800 × 600 with 40 px padding and max zoom 8', () => {
    const single = boundsAround(london, 500_000);
    expect(single.south).toBeCloseTo(49.26161180732125, 9);
    expect(single.east).toBeCloseTo(3.4803929411284398, 9);
    const fittedSingle = fitBounds(single, 800, 600);
    expect(fittedSingle.zoom).toBe(6);
    expect(fittedSingle.center.lat).toBeCloseTo(51.56281626507624, 8);
    expect(fittedSingle.center.lng).toBeCloseTo(london.lng, 8);

    const fittedPair = fitBounds(boundsOf([london, newYork])!, 800, 600);
    expect(fittedPair.zoom).toBe(3);
    expect(fittedPair.center.lat).toBeCloseTo(46.375984152819456, 8);
    expect(fittedPair.center.lng).toBeCloseTo(-37.0669, 8);

    expect(fitBounds(boundsOf([london, london])!, 800, 600).zoom).toBe(8);
    expect(boundsOf([])).toBeNull();
  });
});
