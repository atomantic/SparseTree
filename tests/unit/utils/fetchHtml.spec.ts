import { afterEach, expect, it, vi } from 'vitest';
import { fetchHtml } from '../../../server/src/utils/fetchHtml.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('follows a relative redirect with the same deadline', async () => {
  const signal = new AbortController().signal;
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal);
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '../article' } }))
    .mockResolvedValueOnce(new Response('<title>Article</title>'));
  vi.stubGlobal('fetch', fetch);

  await expect(fetchHtml('https://example.test/wiki/original')).resolves.toBe('<title>Article</title>');
  expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
  expect(fetch).toHaveBeenNthCalledWith(2, new URL('https://example.test/article'), expect.objectContaining({ signal }));
});

it('reports a 503 without accepting the error page', async () => {
  const response = new Response('<title>Unavailable</title>', { status: 503 });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

  await expect(fetchHtml('https://example.test/wiki/article')).rejects.toThrow('HTTP 503');
  expect(response.bodyUsed).toBe(true);
});

it('rejects an HTTP redirect before requesting the target', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(null, { status: 302, headers: { Location: 'http://example.test/article' } }),
  );
  vi.stubGlobal('fetch', fetch);

  await expect(fetchHtml('https://example.test/wiki/original')).rejects.toThrow('expected an HTTPS URL');
  expect(fetch).toHaveBeenCalledTimes(1);
});
