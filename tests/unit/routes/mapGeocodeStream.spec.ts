import { describe, expect, it, vi } from 'vitest';
import { createServerApp } from '../../../server/src/lib/http.ts';
import { openSse } from '../../utils/openSse.ts';

const batchGeocode = vi.fn();

vi.mock('../../../server/src/services/geocode.service.ts', () => ({
  geocodeService: { batchGeocode, getGeocodeStats: vi.fn(), resetNotFound: vi.fn() },
}));
vi.mock('../../../server/src/services/map.service.ts', () => ({
  mapService: { getUngeocodedPlaces: vi.fn(() => ['First place', 'Second place']) },
}));
vi.mock('../../../server/src/services/database.service.ts', () => ({
  databaseService: { resolveDbId: vi.fn(async () => 'db-1') },
}));
vi.mock('../../../server/src/lib/logger.ts', () => ({ logger: { api: vi.fn() } }));

const { mapRouter } = await import('../../../server/src/routes/map.routes.ts');

describe('map geocode stream cancellation', () => {
  it('aborts the batch when the SSE client disconnects', async () => {
    let receivedSignal: AbortSignal | undefined;
    const cleanup = vi.fn();
    batchGeocode.mockImplementation(async function* (_places: string[], signal: AbortSignal) {
      receivedSignal = signal;
      try {
        yield { type: 'progress', current: 1, total: 2 };
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      } finally {
        cleanup();
      }
    });

    const app = createServerApp().use('/api/map', mapRouter);
    const stream = await openSse(app, '/api/map/geocode/stream?dbId=db-1');
    try {
      await vi.waitFor(() => expect(stream.text).toContain('"type":"progress"'));
      expect(stream.status).toBe(200);
      expect(receivedSignal?.aborted).toBe(false);
      stream.disconnect();
      await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
      expect(receivedSignal?.aborted).toBe(true);
      expect(stream.text).not.toContain('"type":"complete"');
    } finally {
      await stream.close();
    }
  });
});
