import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('dismissed AI discovery API', () => {
  it('restores one person with the existing delete endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { success: true } }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.restoreDismissed('tree', 'person / 1')).resolves.toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/ai-discovery/tree/dismissed/person%20%2F%201', {
      headers: { 'Content-Type': 'application/json' }, method: 'DELETE',
    });
  });

  it('clears all dismissed people and preserves server errors', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: { cleared: 3 } }) })
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ success: false, error: 'Database unavailable' }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.clearDismissed('tree')).resolves.toEqual({ cleared: 3 });
    await expect(api.clearDismissed('tree')).rejects.toMatchObject({ message: 'Database unavailable', status: 503 });
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/ai-discovery/tree/dismissed', {
      headers: { 'Content-Type': 'application/json' }, method: 'DELETE',
    });
  });
});
