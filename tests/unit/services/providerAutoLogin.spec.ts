import type { Page } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ancestryUploadService } from '../../../server/src/services/ancestry-upload.service.js';
import { browserService } from '../../../server/src/services/browser.service.js';
import { credentialsService } from '../../../server/src/services/credentials.service.js';
import { familySearchUploadService } from '../../../server/src/services/familysearch-upload.service.js';
import { linkAncestry } from '../../../server/src/services/platform-linking.service.js';
import { providerService } from '../../../server/src/services/provider.service.js';
import { handleLoginIfNeeded } from '../../../server/src/services/scraper.service.js';
import { getScraper } from '../../../server/src/services/scrapers/index.js';

const ancestryProfile = 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts';
const ancestrySignIn = 'https://www.ancestry.com/signin';
const familySearchProfile = 'https://www.familysearch.org/tree/person/details/ABCD-123';
const familySearchSignIn = 'https://ident.familysearch.org/identity/login';
const signedOutMessage = (name: string) =>
  `Signed out of ${name}. Log in on the Providers page, or turn on auto-login there.`;

function setAutoLogin(autoLoginEnabled?: boolean) {
  return vi.spyOn(providerService, 'getConfig').mockImplementation(provider => ({
    provider,
    enabled: true,
    browserScrapeEnabled: true,
    browserLoggedIn: false,
    rateLimit: { minDelayMs: 1000, maxDelayMs: 2000 },
    autoLoginEnabled,
  }));
}

function stubSessionCheck(page: Page, loggedIn = false) {
  vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
  vi.spyOn(browserService, 'getWorkerPage').mockResolvedValue(page);
  vi.spyOn(getScraper('familysearch'), 'checkLoginStatus').mockResolvedValue(loggedIn);
}

afterEach(() => vi.restoreAllMocks());

describe('provider auto-login consent', () => {
  it.each([
    ['credentials', false],
    ['google', undefined],
  ] as const)('blocks automatic %s sign-in before looking up the login method', async (method, enabled) => {
    setAutoLogin(enabled);
    const evaluate = vi.fn();
    stubSessionCheck({ url: () => familySearchSignIn, evaluate } as unknown as Page);
    const getMethod = vi.spyOn(credentialsService, 'getAutoLoginMethod').mockReturnValue(method);
    const getCredentials = vi.spyOn(credentialsService, 'getCredentials').mockReturnValue(null);
    const createPage = vi.spyOn(browserService, 'createPage');

    await expect(providerService.ensureAuthenticated('familysearch')).resolves.toEqual({
      authenticated: false,
      error: signedOutMessage('FamilySearch'),
    });
    expect(getMethod).not.toHaveBeenCalled();
    expect(getCredentials).not.toHaveBeenCalled();
    expect(createPage).not.toHaveBeenCalled();
    expect(evaluate).not.toHaveBeenCalled();
  });

  it.each([
    ['automatic sign-in with consent', true, {}],
    ['explicit Login Now', false, { manualLogin: true }],
  ] as const)('submits saved credentials for %s', async (_, enabled, options) => {
    setAutoLogin(enabled);
    const page = {} as Page;
    stubSessionCheck(page);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);
    vi.spyOn(providerService, 'saveConfig').mockImplementation(config => config);
    vi.spyOn(credentialsService, 'getAutoLoginMethod').mockReturnValue('credentials');
    vi.spyOn(credentialsService, 'getCredentials').mockReturnValue({
      username: 'test-login',
      password: 'test-password',
    });
    const performLogin = vi.spyOn(getScraper('familysearch'), 'performLogin').mockResolvedValue(true);

    await expect(providerService.ensureAuthenticated('familysearch', options)).resolves.toEqual({
      authenticated: true,
      method: 'credentials',
    });
    expect(performLogin).toHaveBeenCalledWith(page, 'test-login', 'test-password');
  });

  it('uses a valid provider session with auto-login off', async () => {
    const getConfig = setAutoLogin(false);
    stubSessionCheck({} as Page, true);

    await expect(providerService.ensureAuthenticated('familysearch')).resolves.toEqual({
      authenticated: true,
      alreadyLoggedIn: true,
    });
    expect(getConfig).not.toHaveBeenCalled();
  });

  it.each([
    ['profile linking', (_page: Page) => linkAncestry('synthetic-person', ancestryProfile)],
    ['upload', (page: Page) => ancestryUploadService.handleLoginIfNeeded(page, ancestryProfile)],
  ] as const)('blocks Ancestry %s from reading or submitting saved credentials', async (_, login) => {
    setAutoLogin(false);
    const close = vi.fn().mockResolvedValue(undefined);
    const page = {
      url: () => ancestrySignIn,
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      close,
    } as unknown as Page;
    vi.spyOn(browserService, 'verifyAndReconnect').mockResolvedValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);
    const getCredentials = vi.spyOn(credentialsService, 'getCredentials').mockReturnValue(null);
    const performLogin = vi.spyOn(getScraper('ancestry'), 'performLogin');

    await expect(login(page)).rejects.toThrow(signedOutMessage('Ancestry'));
    expect(getCredentials).not.toHaveBeenCalled();
    expect(performLogin).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['scrape', (page: Page) => handleLoginIfNeeded(page, familySearchProfile)],
    ['upload', (page: Page) => familySearchUploadService.handleLoginIfNeeded(page)],
  ] as const)('blocks FamilySearch %s from opening Google sign-in', async (_, login) => {
    setAutoLogin(false);
    const click = vi.fn();
    const lookupGoogleButton = vi.fn().mockResolvedValue({ click });
    const page = { url: () => familySearchSignIn, $: lookupGoogleButton } as unknown as Page;

    await expect(login(page)).rejects.toThrow(signedOutMessage('FamilySearch'));
    expect(lookupGoogleButton).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it.each([
    ['Ancestry upload', ancestryProfile, (page: Page) => ancestryUploadService.handleLoginIfNeeded(page, ancestryProfile)],
    ['FamilySearch scrape', familySearchProfile, (page: Page) => handleLoginIfNeeded(page, familySearchProfile)],
    ['FamilySearch upload', familySearchProfile, (page: Page) => familySearchUploadService.handleLoginIfNeeded(page)],
  ] as const)('keeps the existing session for %s with auto-login off', async (_, url, login) => {
    const getConfig = setAutoLogin(false);

    await expect(login({ url: () => url } as Page)).resolves.toBeNull();
    expect(getConfig).not.toHaveBeenCalled();
  });
});
