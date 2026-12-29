import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, lstat, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { downloadImage } from '../../../server/src/utils/downloadImage.ts';

it.each([
  { scenario: 'a complete photo', status: 200, error: undefined },
  { scenario: 'HTTP 404', status: 404, error: 'HTTP 404' },
  { scenario: 'HTML', status: 200, error: 'received text', contentType: 'text/html' },
  { scenario: 'a relative redirect', status: 200, error: undefined, redirect: true },
  { scenario: 'a stalled body', status: 200, error: 'timed out', stall: true },
  { scenario: 'a canceled download', status: 200, error: 'canceled', stall: true, cancel: true },
  { scenario: 'a truncated body', status: 200, error: 'terminated', truncated: true },
])('replaces the cached photo only after a complete download from $scenario', async ({ status, error, truncated, contentType, redirect, stall, cancel }) => {
  const dir = await mkdtemp(join(tmpdir(), 'sparsetree-download-test-'));
  const original = 'person-ancestry.jpg';
  const cached = 'person-familysearch.jpg';
  const destination = join(dir, cached);
  const controller = new AbortController();
  const timeout = stall && !cancel
    ? vi.spyOn(AbortSignal, 'timeout').mockImplementationOnce(() => controller.signal)
    : undefined;
  const server = http.createServer((request, response) => {
    if (redirect && request.url === '/portrait.jpg') {
      response.writeHead(302, { Location: 'actual.jpg' }).end();
      return;
    }
    if (truncated) {
      response.setHeader('Content-Length', '100');
      response.setHeader('Connection', 'close');
    }
    response.writeHead(status, { 'Content-Type': contentType ?? 'image/jpeg' });
    if (stall) {
      response.write('partial photo');
      setTimeout(() => {
        const reason = cancel
          ? new DOMException('Canceled', 'AbortError')
          : new DOMException('Timed out', 'TimeoutError');
        controller.abort(reason);
      }, 50).unref();
      return;
    }
    response.end('downloaded photo');
  });
  try {
    await writeFile(join(dir, original), 'original photo');
    await symlink(original, destination);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
    const download = downloadImage(`http://127.0.0.1:${address.port}/portrait.jpg`, destination, cancel ? controller.signal : undefined);
    if (stall) {
      await expect(download).rejects.toMatchObject({ name: cancel ? 'AbortError' : 'TimeoutError' });
      if (timeout) expect(timeout).toHaveBeenCalledWith(60_000);
    } else if (error) {
      await expect(download).rejects.toThrow(error);
    } else {
      await download;
    }
    expect(await readFile(join(dir, original), 'utf8')).toBe('original photo');
    expect(await readFile(destination, 'utf8')).toBe(error ? 'original photo' : 'downloaded photo');
    expect((await lstat(destination)).isSymbolicLink()).toBe(Boolean(error));
    expect((await readdir(dir)).sort()).toEqual([original, cached]);
  } finally {
    timeout?.mockRestore();
    server.close();
    server.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
  }
});
