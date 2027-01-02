import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  wait: vi.fn().mockResolvedValue(undefined),
  getWorkerPage: vi.fn(),
}));

vi.mock('node:timers/promises', { spy: true });
vi.mock('../../../server/src/utils/paths.ts', () => ({ DATA_DIR: mkdtempSync(join(tmpdir(), 'sparsetree-provider-rate-')) }));
vi.mock('../../../server/src/services/browser.service.ts', () => ({
  browserService: {
    verifyAndReconnect: async () => true,
    getWorkerPage: mocks.getWorkerPage,
  },
}));
vi.mock('../../../server/src/services/credentials.service.ts', () => ({ credentialsService: {} }));
vi.mock('../../../server/src/services/augmentation.service.ts', () => ({
  augmentationService: { getAugmentation: async () => ({ platforms: [{ platform: 'ancestry', url: 'url' }] }) },
}));
vi.mock('../../../server/src/services/platform-linking.service.ts', () => ({
  parseAncestryUrl: () => ({ treeId: 'tree', ancestryPersonId: 'person' }),
}));
vi.mock('../../../server/src/services/integrity.service.ts', () => ({
  integrityService: { getParentLinkageGaps: async () => [{ childId: 'first' }, { childId: 'second' }] },
}));
vi.mock('../../../server/src/services/parent-discovery.service.ts', () => ({
  parentDiscoveryService: { discoverParentIds: async () => ({ discovered: [], skipped: [] }) },
}));

const { setTimeout: wait } = await import('node:timers/promises');
const { DATA_DIR } = await import('../../../server/src/utils/paths.ts');
const { providerService } = await import('../../../server/src/services/provider.service.ts');
const { bulkDiscoveryService } = await import('../../../server/src/services/bulk-discovery.service.ts');
const { ancestryHintsService } = await import('../../../server/src/services/ancestry-hints.service.ts');

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(DATA_DIR, { recursive: true, force: true });
});

function writeSavedConfig(rateLimit?: unknown) {
  writeFileSync(providerService.getConfigPath(), JSON.stringify({
    lastUpdated: '2026-12-29T00:00:00.000Z',
    providers: {
      ancestry: {
        provider: 'ancestry',
        rateLimit,
        autoLoginEnabled: true,
        autoLoginMethod: 'credentials',
        enabled: false,
        defaultTreeId: 'old-tree',
        browserScrapeEnabled: false,
        browserLoggedIn: true,
        browserLastLogin: '2026-12-28T00:00:00.000Z',
        hasCredentials: true,
      },
    },
  }));
}

describe('saved provider rate limits', () => {
  it.each([
    { name: 'configured range', rateLimit: { minDelayMs: 300, maxDelayMs: 400 }, expectedDelay: 350 },
    { name: 'reversed range', rateLimit: { minDelayMs: 400, maxDelayMs: 300 }, expectedDelay: 2000 },
    { name: 'missing range', rateLimit: undefined, expectedDelay: 2000 },
  ])('uses the $name for Discover All and Ancestry hints', async ({ rateLimit, expectedDelay }) => {
    writeSavedConfig(rateLimit);
    vi.spyOn(providerService, 'ensureAuthenticated').mockResolvedValue({ authenticated: true });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.mocked(wait).mockClear().mockResolvedValue(undefined);
    mocks.wait.mockClear();

    const locator = {
      count: vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(0),
      filter: vi.fn().mockReturnThis(),
      nth: vi.fn().mockReturnThis(),
      locator: vi.fn().mockReturnThis(),
      first: vi.fn().mockReturnThis(),
      isVisible: vi.fn().mockResolvedValue(false),
    };
    mocks.getWorkerPage.mockResolvedValue({
      $: vi.fn().mockResolvedValue(null),
      url: () => 'https://www.ancestry.com/hints',
      goto: vi.fn().mockResolvedValue(undefined),
      locator: () => locator,
      waitForTimeout: mocks.wait,
    });

    const events = await Array.fromAsync(bulkDiscoveryService.discoverAllMissingLinks('db', 'ancestry'));
    expect(events.at(-1)).toMatchObject({ type: 'completed', total: 2 });
    expect(wait).toHaveBeenCalledExactlyOnceWith(expectedDelay, undefined, { signal: expect.any(AbortSignal) });

    const result = await ancestryHintsService.processPersonHints('person');
    expect(result).toMatchObject({ hintsFound: 2, hintsSkipped: 1 });
    expect(mocks.wait.mock.calls.map(([delay]) => delay)).toEqual([2000, 1000, expectedDelay, 2000, 1000]);
  });

  it('does not retry login when bulk update has checked the session', async () => {
    const auth = vi.spyOn(providerService, 'ensureAuthenticated')
      .mockReset()
      .mockResolvedValue({ authenticated: false, error: 'Login failed' });
    mocks.getWorkerPage.mockResolvedValue({
      $: vi.fn().mockResolvedValue(null),
      url: () => 'https://www.ancestry.com/account/signin',
      waitForTimeout: mocks.wait,
    });

    const result = await ancestryHintsService.processPersonHints('person', undefined, { sessionChecked: true });
    expect(result.errors).toEqual(['Authentication required - please log in to Ancestry']);
    expect(auth).not.toHaveBeenCalled();

    const standalone = await ancestryHintsService.processPersonHints('person');
    expect(standalone.errors).toEqual(['Login failed']);
    expect(auth).toHaveBeenCalledExactlyOnceWith('ancestry');
  });

  it('ignores legacy flags and keeps auto-login preferences', () => {
    writeSavedConfig({ minDelayMs: 0, maxDelayMs: 0 });

    expect(providerService.getConfig('ancestry')).toEqual({
      provider: 'ancestry',
      rateLimit: { minDelayMs: 0, maxDelayMs: 0 },
      autoLoginEnabled: true,
      autoLoginMethod: 'credentials',
    });
  });
});

describe('Ancestry hint cancellation', () => {
  it.each(['save', 'reload'])('stops before the next %s when cancelled', async (boundary) => {
    const controller = new AbortController();
    const reason = new Error('Hints cancelled');
    writeSavedConfig({ minDelayMs: 100, maxDelayMs: 100 });
    vi.mocked(wait).mockReset().mockImplementation(async delay => {
      if (boundary === 'reload' && delay === 100) controller.abort(reason);
    });

    const review = {
      filter: vi.fn().mockReturnThis(),
      first: vi.fn().mockReturnThis(),
      isVisible: vi.fn().mockResolvedValue(true),
      click: vi.fn().mockResolvedValue(undefined),
    };
    const save = {
      filter: vi.fn().mockReturnThis(),
      first: vi.fn().mockReturnThis(),
      isVisible: vi.fn(async () => {
        if (boundary === 'save') controller.abort(reason);
        return true;
      }),
      click: vi.fn().mockResolvedValue(undefined),
    };
    const cards = {
      filter: vi.fn().mockReturnThis(),
      count: vi.fn().mockResolvedValue(2),
      nth: vi.fn().mockReturnThis(),
      locator: vi.fn().mockReturnValue(review),
    };
    const goto = vi.fn();
    mocks.getWorkerPage.mockClear().mockResolvedValue({
      $: vi.fn().mockResolvedValue(null),
      $$: vi.fn().mockResolvedValue([]),
      url: () => 'https://www.ancestry.com/hints',
      goto,
      locator: (selector: string) => {
        if (selector.includes('hint-card')) return cards;
        if (selector.includes('Save to tree')) return save;
        return review;
      },
      waitForSelector: vi.fn().mockResolvedValue(null),
    });

    await expect(ancestryHintsService.processPersonHints('person', controller.signal, { sessionChecked: true }))
      .rejects.toBe(reason);

    expect(mocks.getWorkerPage).toHaveBeenCalledTimes(1);
    expect(review.click).toHaveBeenCalledTimes(1);
    expect(save.click).toHaveBeenCalledTimes(boundary === 'save' ? 0 : 1);
    expect(goto).not.toHaveBeenCalled();
  });

  it('aborts an in-flight bulk discovery rate-limit wait on requestCancel and emits cancelled', async () => {
    vi.spyOn(providerService, 'ensureAuthenticated').mockResolvedValue({ authenticated: true });
    let capturedSignal: AbortSignal | undefined;
    vi.mocked(wait).mockImplementationOnce((_ms: number, _val?: unknown, opts?: { signal?: AbortSignal }) => {
      capturedSignal = opts?.signal;
      return new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(opts.signal?.reason ?? new Error('Aborted')), { once: true });
        bulkDiscoveryService.requestCancel();
      });
    });

    const events = await Array.fromAsync(bulkDiscoveryService.discoverAllMissingLinks('db', 'ancestry'));
    expect(capturedSignal?.aborted).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'cancelled', current: 1, total: 2 });
    expect(bulkDiscoveryService.isRunning()).toBe(false);
  });
});
