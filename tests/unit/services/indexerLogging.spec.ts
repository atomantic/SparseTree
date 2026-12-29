import { spawn } from 'child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { browserService } from '../../../server/src/services/browser.service.js';
import { indexerService } from '../../../server/src/services/indexer.service.js';
import { sseManager } from '../../../server/src/utils/sseManager.js';

vi.mock('child_process', () => ({ spawn: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

it('streams ancestor output and progress while logging only CLI stderr', async () => {
  const stdout = new EventEmitter();
  const stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdout, stderr });
  vi.mocked(spawn).mockImplementation(() => {
    queueMicrotask(() => {
      stdout.emit('data', Buffer.from(line));
      stderr.end('Synthetic CLI error');
      stderr.once('end', () => child.emit('close', 0));
    });
    return child as unknown as ReturnType<typeof spawn>;
  });
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'getFamilySearchToken')
    .mockResolvedValue({ token: 'synthetic-token', cookies: [] });
  const broadcast = vi.spyOn(sseManager, 'broadcast').mockImplementation(() => {});
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const line = '✅ 001 TEST-123 (TEST-456+TEST-789) 1900 Synthetic Ancestor, Test City';

  await indexerService.runIndexing({ rootId: 'TEST-001' }, 'test-job', {
    new: 0,
    cached: 0,
    refreshed: 0,
    generations: 0,
    deepest: '',
  });

  expect(broadcast).toHaveBeenCalledWith('output', expect.objectContaining({
    data: { jobId: 'test-job', line },
  }));
  expect(broadcast).toHaveBeenCalledWith('progress', expect.objectContaining({
    data: {
      jobId: 'test-job',
      progress: expect.objectContaining({ generations: 1, currentPerson: 'TEST-123', new: 1 }),
    },
  }));
  expect(log.mock.calls.flat().join('\n')).not.toContain('Synthetic Ancestor');
  expect(error.mock.calls.flat().join('\n')).toContain('Synthetic CLI error');
});

it('publishes the final CLI error line as the indexer job error', async () => {
  const stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stderr });
  const message = 'FamilySearch session expired. Log in again and restart indexing.';
  vi.mocked(spawn).mockImplementation(() => {
    queueMicrotask(() => {
      stderr.write('Earlier error\nFamilySearch session');
      stderr.end(' expired. Log in again and restart indexing.\n\n');
    });
    stderr.once('end', () => child.emit('close', 1));
    return child as unknown as ReturnType<typeof spawn>;
  });
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'getFamilySearchToken')
    .mockResolvedValue({ token: 'synthetic-token', cookies: [] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const broadcast = vi.spyOn(sseManager, 'broadcast').mockImplementation(() => {});

  const status = await indexerService.startIndexing({ rootId: 'TEST-001' });
  await vi.waitFor(() => {
    expect(indexerService.getStatus()).toMatchObject({ status: 'error', error: message });
  });
  expect(broadcast).toHaveBeenCalledWith('error', expect.objectContaining({
    data: { jobId: status.jobId, message },
  }));
});


it('reports a graceful CLI stop after sending SIGINT to the Node process', async () => {
  const child = Object.assign(new EventEmitter(), {
    kill: vi.fn(() => {
      queueMicrotask(() => child.emit('close', 0));
      return true;
    }),
  });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'getFamilySearchToken')
    .mockResolvedValue({ token: 'synthetic-token', cookies: [] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const broadcast = vi.spyOn(sseManager, 'broadcast').mockImplementation(() => {});
  const status = await indexerService.startIndexing({ rootId: 'TEST-001' });

  expect(spawn).toHaveBeenLastCalledWith(
    process.execPath,
    ['--import', 'tsx', 'scripts/index.ts', 'TEST-001'],
    expect.anything(),
  );
  await indexerService.stopIndexing();
  expect(child.kill).toHaveBeenCalledWith('SIGINT');
  await vi.waitFor(() => {
    expect(indexerService.getStatus()).toMatchObject({ status: 'idle' });
  });
  expect(broadcast).toHaveBeenCalledWith('stopped', expect.objectContaining({
    data: expect.objectContaining({ jobId: status.jobId }),
  }));
});

it('honors Stop while waiting for the browser token', async () => {
  vi.mocked(spawn).mockClear();
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  const token = Promise.withResolvers<Awaited<ReturnType<typeof browserService.getFamilySearchToken>>>();
  vi.spyOn(browserService, 'getFamilySearchToken').mockReturnValue(token.promise);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(sseManager, 'broadcast').mockImplementation(() => {});

  await indexerService.startIndexing({ rootId: 'TEST-001' });
  await indexerService.stopIndexing();
  expect(indexerService.getStatus()).toMatchObject({ status: 'stopping' });
  token.resolve({ token: 'synthetic-token', cookies: [] });
  await vi.waitFor(() => {
    expect(indexerService.getStatus()).toMatchObject({ status: 'idle' });
  });
  expect(spawn).not.toHaveBeenCalled();
});
