import { createServerApp } from '../../../server/src/lib/http.ts';
import { openSse } from '../../utils/openSse.ts';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const makeService = () => ({ isRunning: vi.fn(() => false), getActiveOperationId: vi.fn(() => 'operation-1'), requestCancel: vi.fn(), run: vi.fn() });
  return { update: makeService(), bulk: makeService(), scrape: vi.fn() };
});
vi.mock('../../../server/src/services/ancestry-update.service.ts', () => ({ ancestryUpdateService: { ...mocks.update, runAncestryUpdate: mocks.update.run } }));
vi.mock('../../../server/src/services/bulk-discovery.service.ts', () => ({ bulkDiscoveryService: { ...mocks.bulk, discoverAllMissingLinks: mocks.bulk.run } }));
vi.mock('../../../server/src/services/scraper.service.ts', () => ({ scraperService: { scrapePerson: mocks.scrape } }));
vi.mock('../../../server/src/services/id-mapping.service.ts', () => ({ idMappingService: { resolveId: vi.fn() } }));
vi.mock('../../../server/src/services/browser.service.ts', () => ({ browserService: {} }));
vi.mock('../../../server/src/services/integrity.service.ts', () => ({ integrityService: {} }));
vi.mock('../../../server/src/lib/logger.ts', () => ({ logger: { start: vi.fn(), warn: vi.fn() } }));

const { ancestryUpdateRouter } = await import('../../../server/src/routes/ancestry-update.routes.ts');
const { integrityRouter } = await import('../../../server/src/routes/integrity.routes.ts');
const { browserRouter } = await import('../../../server/src/routes/browser.routes.ts');

const app = createServerApp()
  .use('/update', ancestryUpdateRouter)
  .use('/integrity', integrityRouter)
  .use('/browser', browserRouter);
const updatePath = '/update/db-1/events?rootPersonId=root';
const bulkPath = '/integrity/db-1/discover-all/events?provider=familysearch';
const scrapePath = '/browser/scrape/KWCJ-QVS';

beforeEach(() => vi.clearAllMocks());

describe('owning SSE route cancellation', () => {
  it.each([
    ['ancestry update', updatePath, mocks.update],
    ['bulk discovery', bulkPath, mocks.bulk],
  ] as const)('cancels %s exactly once and closes its iterator', async (_name, path, service) => {
    let signal: AbortSignal | undefined;
    const cleanup = vi.fn();
    service.run.mockImplementation(async function* (...args: unknown[]) {
      signal = args.at(-1) as AbortSignal;
      try {
        yield { type: 'started', operationId: 'operation-1' };
        await new Promise<void>(resolve => signal!.addEventListener('abort', () => resolve(), { once: true }));
        yield { type: 'completed' };
      } finally {
        cleanup();
      }
    });
    const stream = await openSse(app, path);
    try {
      await vi.waitFor(() => expect(stream.text).toContain('"type":"started"'));
      expect(stream.status).toBe(200);
      expect(signal?.aborted).toBe(false);
      stream.disconnect();
      await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
      expect(service.requestCancel).toHaveBeenCalledTimes(1);
      expect(signal?.aborted).toBe(true);
      expect(stream.text).not.toContain('"type":"completed"');
    } finally {
      await stream.close();
    }
  });

  it('passes an aborted signal to the browser scraper without writing terminal events', async () => {
    let signal: AbortSignal | undefined;
    const cancelled = vi.fn();
    mocks.scrape.mockImplementation(async (_id, _progress, receivedSignal) => {
      signal = receivedSignal;
      await new Promise<void>(resolve => signal!.addEventListener('abort', () => resolve(), { once: true }));
      cancelled();
      throw signal!.reason;
    });
    const stream = await openSse(app, scrapePath);
    try {
      await vi.waitFor(() => expect(mocks.scrape).toHaveBeenCalledTimes(1));
      expect(signal?.aborted).toBe(false);
      stream.disconnect();
      await vi.waitFor(() => expect(cancelled).toHaveBeenCalledTimes(1));
      expect(signal?.aborted).toBe(true);
      expect(stream.text).not.toMatch(/event:/);
    } finally {
      await stream.close();
    }
  });

  it('delivers one terminal event and does not cancel normal completion', async () => {
    mocks.update.run.mockImplementation(async function* () { yield { type: 'completed' }; });
    const response = await request(app).get(updatePath).expect(200);
    expect(response.text.trim().split('\n\n')).toEqual(['data: {"type":"completed"}']);
    expect(mocks.update.requestCancel).not.toHaveBeenCalled();
  });

  it('delivers a single browser scrape terminal event', async () => {
    mocks.scrape.mockImplementation(async (_id, progress) => {
      const data = { id: 'KWCJ-QVS' };
      progress({ phase: 'complete', data });
      return data;
    });
    const response = await request(app).get(scrapePath).expect(200);
    expect(response.text.trim().split('\n\n')).toEqual([
      'event: complete\ndata: {"data":{"id":"KWCJ-QVS"},"personId":"KWCJ-QVS"}',
    ]);
  });

  it('keeps a real HTTP stream alive after its incoming GET completes', async () => {
    mocks.update.run.mockImplementation(async function* () {
      yield { type: 'started' };
      await new Promise(resolve => setTimeout(resolve, 10));
      yield { type: 'completed' };
    });
    const response = await request(app).get(updatePath).expect(200);
    expect(response.text).toContain('started');
    expect(response.text).toContain('completed');
    expect(mocks.update.requestCancel).not.toHaveBeenCalled();
  });

  it('does not cancel a separately running bulk background operation', async () => {
    mocks.bulk.isRunning.mockReturnValueOnce(true);
    const response = await request(app).get(bulkPath).expect(200);
    expect(response.text).toContain('A bulk discovery operation is already running.');
    expect(mocks.bulk.run).not.toHaveBeenCalled();
    expect(mocks.bulk.requestCancel).not.toHaveBeenCalled();
  });
});
