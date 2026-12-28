import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeocodeProgressBar } from './GeocodeProgressBar';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('closes the stream and reloads the map when geocoding is cancelled', () => {
  const close = vi.fn();
  vi.stubGlobal('EventSource', class {
    close = close;
  });
  const onComplete = vi.fn();
  render(
    <GeocodeProgressBar
      ungeocoded={['Ohio', 'Texas']}
      geocodeStats={{ resolved: 0, pending: 2, notFound: 0, error: 0, total: 2 }}
      dbId="tree"
      onComplete={onComplete}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Geocode Places' }));
  expect(onComplete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(close).toHaveBeenCalledOnce();
  expect(onComplete).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Geocode Places' })).toBeTruthy();
});
