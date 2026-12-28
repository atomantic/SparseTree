import { spawn } from 'child_process';
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { browserService } from '../../../server/src/services/browser.service.js';
import { indexerService } from '../../../server/src/services/indexer.service.js';
import { sseManager } from '../../../server/src/utils/sseManager.js';

vi.mock('child_process', () => ({ spawn: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

it('streams ancestor output and progress while logging only CLI stderr', async () => {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const child = Object.assign(new EventEmitter(), { stdout, stderr });
  vi.mocked(spawn).mockImplementation(() => {
    queueMicrotask(() => {
      stdout.emit('data', Buffer.from(line));
      stderr.emit('data', Buffer.from('Synthetic CLI error'));
      child.emit('close', 0);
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
