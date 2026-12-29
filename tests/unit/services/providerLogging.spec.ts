import type { Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { urlForLog } from '../../../server/src/lib/logger.js';
import { browserService } from '../../../server/src/services/browser.service.js';
import { credentialsService } from '../../../server/src/services/credentials.service.js';
import { familySearchUploadService } from '../../../server/src/services/familysearch-upload.service.js';
import { linkAncestry } from '../../../server/src/services/platform-linking.service.js';
import { providerService } from '../../../server/src/services/provider.service.js';
import { handleLoginIfNeeded } from '../../../server/src/services/scraper.service.js';
import { getScraper } from '../../../server/src/services/scrapers/index.js';

function captureConsole() {
  const streams = [
    vi.spyOn(console, 'log').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
  ];
  return () => streams.flatMap(stream => stream.mock.calls).flat().join('\n');
}

afterEach(() => vi.restoreAllMocks());

describe('provider log privacy', () => {
  beforeEach(() => {
    vi.spyOn(providerService, 'getConfig').mockImplementation(provider => ({
      provider,
      enabled: true,
      browserScrapeEnabled: true,
      browserLoggedIn: false,
      rateLimit: { minDelayMs: 1000, maxDelayMs: 2000 },
      autoLoginEnabled: true,
    }));
  });

  const query = '?state=fake-state&token=fake-token&login_hint=fake-user';
  const login = 'https://ident.familysearch.org/identity/login';
  const accountPicker = 'https://accounts.google.com/signin';
  const pedigree = 'https://www.familysearch.org/tree/pedigree';
  const target = 'https://www.familysearch.org/tree/person/details/ABCD-123';

  it('keeps only the HTTP origin and path for logging', () => {
    expect(urlForLog(`https://user:password@example.com:8080/signin${query}#secret`))
      .toBe('https://example.com:8080/signin');
    expect(urlForLog(`invalid${query}`)).toBe('[unavailable URL]');
    expect(urlForLog(`data:text/plain,${query}`)).toBe('[unavailable URL]');
  });

  it.each([
    ['scraper', (page: Page) => handleLoginIfNeeded(page, target + query), target],
    ['upload', (page: Page) => familySearchUploadService.handleLoginIfNeeded(page), pedigree],
  ] as const)('sanitizes the FamilySearch %s login flow', async (_, handleLogin, finalUrl) => {
    const readLogs = captureConsole();
    let currentUrl = login + query;
    const click = vi.fn(async () => { currentUrl = accountPicker + query; });
    const page = {
      url: () => currentUrl,
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      $: vi.fn().mockResolvedValue({ click }),
      waitForURL: vi.fn(async () => { currentUrl = pedigree + query; }),
      waitForLoadState: vi.fn().mockResolvedValue(undefined),
      goto: vi.fn(async (url: string) => { currentUrl = url; }),
    } as unknown as Page;

    expect(await handleLogin(page)).toBe(finalUrl + query);
    expect(click).toHaveBeenCalledOnce();
    const logs = readLogs();
    expect(logs).toContain(login);
    expect(logs).toContain(accountPicker);
    expect(logs).toContain(finalUrl);
    expect(logs).not.toMatch(/fake-state|fake-token|fake-user|login_hint/);
  });

  it('uses the saved Ancestry username without logging it', async () => {
    const readLogs = captureConsole();
    const username = 'test-ancestry-login@example.invalid';
    const password = 'test-ancestry-password';
    const page = {
      url: () => 'https://www.ancestry.com/signin',
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;
    vi.spyOn(browserService, 'verifyAndReconnect').mockResolvedValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);
    vi.spyOn(credentialsService, 'getCredentials').mockReturnValue({ username, password });
    const performLogin = vi.spyOn(getScraper('ancestry'), 'performLogin')
      .mockRejectedValue(new Error(`Synthetic login failure for ${username}`));

    await expect(linkAncestry('synthetic-person', 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts'))
      .rejects.toThrow('Auto-login failed');
    expect(performLogin).toHaveBeenCalledWith(page, username, password);
    const logs = readLogs();
    expect(logs).toContain('Auto-login triggered with saved Ancestry credentials');
    expect(logs).not.toContain(username);
    expect(logs).not.toContain(password);
  });
});
