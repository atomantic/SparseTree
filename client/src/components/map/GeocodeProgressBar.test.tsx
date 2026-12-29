import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeocodeProgressBar } from './GeocodeProgressBar';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const geocodeStats = { resolved: 2, pending: 0, notFound: 1, error: 0, total: 3 };

describe('GeocodeProgressBar failed places', () => {
  it('shows failed place names and retries them before reloading map data', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { reset: 1 } }) });
    vi.stubGlobal('fetch', fetchMock);
    const onComplete = vi.fn();

    render(
      <GeocodeProgressBar
        ungeocoded={[]}
        notFoundPlaces={['Old Town']}
        geocodeStats={geocodeStats}
        dbId="db-1"
        onComplete={onComplete}
      />,
    );

    expect(screen.getByText('1 place could not be found')).toBeTruthy();
    fireEvent.click(screen.getByText('Show places'));
    expect(screen.getByText('Old Town')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/map/geocode/reset-not-found', { method: 'POST' }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
  });

  it('renders no banner when all places were found', () => {
    const { container } = render(
      <GeocodeProgressBar
        ungeocoded={[]}
        notFoundPlaces={[]}
        geocodeStats={geocodeStats}
        dbId="db-1"
        onComplete={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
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
      notFoundPlaces={[]}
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
