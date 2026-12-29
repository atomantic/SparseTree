import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, lstat, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { downloadImage } from '../../../server/src/utils/downloadImage.ts';

it.each([
  { scenario: 'a complete photo', status: 200, error: undefined },
  { scenario: 'HTTP 404', status: 404, error: 'HTTP 404' },
  { scenario: 'a truncated body', status: 200, error: 'terminated', truncated: true },
])('preserves the original photo when FamilySearch returns $scenario', async ({ status, error, truncated }) => {
  const dir = await mkdtemp(join(tmpdir(), 'sparsetree-download-test-'));
  const original = 'person-ancestry.jpg';
  const cached = 'person-familysearch.jpg';
  const destination = join(dir, cached);
  const server = http.createServer((_request, response) => {
    if (truncated) {
      response.setHeader('Content-Length', '100');
      response.setHeader('Connection', 'close');
    }
    response.writeHead(status, { 'Content-Type': 'image/jpeg' });
    response.end('downloaded photo');
  });
  try {
    await writeFile(join(dir, original), 'original photo');
    await symlink(original, destination);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
    const download = downloadImage(`http://127.0.0.1:${address.port}/portrait.jpg`, destination);
    if (error) {
      await expect(download).rejects.toThrow(error);
    } else {
      await download;
      expect(await readFile(destination, 'utf8')).toBe('downloaded photo');
    }
    expect(await readFile(join(dir, original), 'utf8')).toBe('original photo');
    expect((await lstat(destination)).isSymbolicLink()).toBe(Boolean(error));
    expect((await readdir(dir)).sort()).toEqual([original, cached]);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
