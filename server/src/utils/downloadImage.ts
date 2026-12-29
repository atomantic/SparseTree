import { createWriteStream } from 'node:fs';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

/** Download a photo and replace the cache entry only after the full body is written. */
export async function downloadImage(url: string, destPath: string, signal?: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(60_000);
  const downloadSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  downloadSignal.throwIfAborted();

  const source = new URL(url);
  if (source.protocol !== 'http:' && source.protocol !== 'https:') {
    throw new Error('Failed to download: expected an HTTP or HTTPS URL');
  }

  // Keep the staging path on the same filesystem as the destination for atomic replacement.
  const tempDir = await mkdtemp(join(dirname(destPath), '.photo-download-'));
  const tempPath = join(tempDir, 'photo');
  try {
    const response = await fetch(source, {
      signal: downloadSignal,
      headers: { 'User-Agent': 'SparseTree/1.0 (https://github.com/atomantic/SparseTree)' },
    });
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw new Error(`Failed to download: HTTP ${response.status}`);
    }
    if (response.headers.get('content-type')?.toLowerCase().startsWith('text/')) {
      await response.body.cancel();
      throw new Error('Failed to download: expected a photo, received text');
    }

    await pipeline(response.body, createWriteStream(tempPath), { signal: downloadSignal });
    downloadSignal.throwIfAborted();
    await rename(tempPath, destPath);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
