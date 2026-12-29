import fs from 'fs';
import path from 'path';
import type {
  BuiltInProvider,
  ProviderRegistry,
  UserProviderConfig,
  ProviderSessionStatus,
  ProviderTreeInfo,
  ProviderOperation,
  ProviderOperationResult,
  EnsureAuthResult
} from '@fsf/shared';
import { browserService, isFamilySearchAuthUrl } from './browser.service.js';
import { credentialsService } from './credentials.service.js';
import { getScraper, getProviderInfo, listProviders, PROVIDER_DEFAULTS } from './scrapers/index.js';
import { logger, urlForLog } from '../lib/logger.js';
import { DATA_DIR } from '../utils/paths.js';

const CONFIG_FILE = path.join(DATA_DIR, 'provider-config.json');

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const runProviderOperation = async <T>(
  provider: BuiltInProvider,
  operation: ProviderOperation,
  action: () => Promise<T>
): Promise<ProviderOperationResult<T>> => action()
  .then(data => ({ success: true as const, data }))
  .catch(error => {
    const message = getErrorMessage(error);
    logger.error(
      'provider-operation',
      `provider=${provider} operation=${operation} error=${message}`
    );

    return {
      success: false as const,
      error: {
        code: 'PROVIDER_OPERATION_FAILED' as const,
        provider,
        operation,
        message
      }
    };
  });

// Node timers treat larger delays as a 1 ms timeout.
const MAX_DELAY_MS = 2_147_483_647;

function resolveRateLimit(provider: BuiltInProvider, saved?: UserProviderConfig['rateLimit']): UserProviderConfig['rateLimit'] {
  if (saved) {
    const { minDelayMs, maxDelayMs } = saved;
    if (Number.isFinite(minDelayMs) && Number.isFinite(maxDelayMs) &&
        minDelayMs >= 0 && maxDelayMs >= minDelayMs && maxDelayMs <= MAX_DELAY_MS) {
      return { minDelayMs, maxDelayMs };
    }
  }
  return PROVIDER_DEFAULTS[provider].rateLimitDefaults;
}

/**
 * Load supported provider settings and ignore obsolete fields from older files.
 */
function loadRegistry(): ProviderRegistry {
  const saved: ProviderRegistry | undefined = fs.existsSync(CONFIG_FILE)
    ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'))
    : undefined;
  const registry: ProviderRegistry = {
    providers: {} as ProviderRegistry['providers'],
    lastUpdated: saved?.lastUpdated ?? new Date().toISOString(),
  };
  let needsSave = !saved;
  for (const provider of listProviders()) {
    const config = saved?.providers[provider];
    registry.providers[provider] = {
      provider,
      rateLimit: resolveRateLimit(provider, config?.rateLimit),
      autoLoginEnabled: config?.autoLoginEnabled,
      autoLoginMethod: config?.autoLoginMethod,
    };
    if (!config) needsSave = true;
  }

  if (needsSave) saveRegistry(registry);
  return registry;
}

/**
 * Save provider registry to disk
 */
function saveRegistry(registry: ProviderRegistry): void {
  registry.lastUpdated = new Date().toISOString();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(registry, null, 2));
}

/**
 * Provider service for managing built-in provider configurations and sessions
 */
export const providerService = {
  /**
   * Get the config file path
   */
  getConfigPath(): string {
    return CONFIG_FILE;
  },

  /**
   * Get all provider configurations
   */
  getAllConfigs(): ProviderRegistry {
    return loadRegistry();
  },

  /**
   * Get configuration for a specific provider
   */
  getConfig(provider: BuiltInProvider): UserProviderConfig {
    const registry = loadRegistry();
    return registry.providers[provider];
  },

  getAutoLoginError(provider: BuiltInProvider): string | undefined {
    if (this.getConfig(provider).autoLoginEnabled === true) return undefined;
    return `Signed out of ${getProviderInfo(provider).displayName}. Log in on the Providers page, or turn on auto-login there.`;
  },

  /**
   * Save/update configuration for a provider
   */
  saveConfig(config: UserProviderConfig): UserProviderConfig {
    const registry = loadRegistry();
    registry.providers[config.provider] = config;
    saveRegistry(registry);
    return config;
  },

  /**
   * Check browser login status for a provider
   */
  async checkSession(provider: BuiltInProvider): Promise<ProviderOperationResult<ProviderSessionStatus>> {
    return runProviderOperation(provider, 'check-session', async () => {
      const scraper = getScraper(provider);

      const status: ProviderSessionStatus = {
        provider,
        loggedIn: false,
        lastChecked: new Date().toISOString()
      };

      if (!browserService.isConnected()) {
        await browserService.connect();
      }

      if (!browserService.isConnected()) {
        throw new Error('Browser connection was not established');
      }

      const page = await browserService.getWorkerPage();
      status.loggedIn = await scraper.checkLoginStatus(page);

      if (status.loggedIn) {
        const userInfo = await scraper.getLoggedInUser(page).catch(() => null);
        status.userName = userInfo?.name;
      }

      return status;
    });
  },

  /**
   * Ensure the user is authenticated with a provider.
   * Checks browser connection, session status, and attempts auto-login if needed.
   */
  async ensureAuthenticated(
    provider: BuiltInProvider,
    { manualLogin = false }: { manualLogin?: boolean } = {}
  ): Promise<EnsureAuthResult> {
    // 1. Check/connect browser
    if (!browserService.isConnected()) {
      await browserService.connect().catch(() => null);
    }
    if (!browserService.isConnected()) {
      return { authenticated: false, error: 'Browser not connected. Connect the browser via Settings > Browser.' };
    }

    // 2. Check current session using worker page
    const page = await browserService.getWorkerPage();
    const scraper = getScraper(provider);
    const loggedIn = await scraper.checkLoginStatus(page).catch(() => false);

    if (loggedIn) {
      return { authenticated: true, alreadyLoggedIn: true };
    }

    if (!manualLogin) {
      const error = this.getAutoLoginError(provider);
      if (error) return { authenticated: false, error };
    }

    // 3. Determine login method
    const loginMethod = credentialsService.getAutoLoginMethod(provider) || 'credentials';

    // 4. Google SSO - click "Sign in with Google" on login page, then wait for OAuth
    if (loginMethod === 'google') {
      logger.start('auth', `Attempting Google SSO auto-login for ${provider}`);

      // Worker page should already be on ident.familysearch.org from checkLoginStatus.
      // If not, navigate to the login page.
      if (!isFamilySearchAuthUrl(page.url())) {
        await page.goto('https://www.familysearch.org/tree/', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(3000);
      }

      // Wait for login page DOM to render
      await page.waitForTimeout(2000);

      // Click the "Sign in with Google" button
      const clicked = await page.evaluate(() => {
        const elements = document.querySelectorAll('button, a, [role="button"], [role="link"]');
        for (const el of elements) {
          const text = el.textContent?.toLowerCase() || '';
          if (text.includes('google')) {
            (el as HTMLElement).click();
            return true;
          }
        }
        return false;
      }).catch(() => false);

      if (!clicked) {
        logger.warn('auth', `Could not find Google login button on ${urlForLog(page.url())}`);
        return { authenticated: false, method: 'google', error: 'Could not find Google login button. Complete login manually in the browser via Settings > Providers.' };
      }

      logger.data('auth', 'Clicked Google login button, waiting for OAuth redirects...');

      // Wait for Google OAuth redirects to settle (Google consent → FamilySearch callback → /tree)
      const deadline = Date.now() + 25000;
      let ssoSuccess = false;
      while (Date.now() < deadline) {
        await page.waitForTimeout(1000);
        const currentUrl = page.url();
        // Landed on FamilySearch (not auth) → success
        if (currentUrl.includes('familysearch.org') && !isFamilySearchAuthUrl(currentUrl)) {
          ssoSuccess = true;
          break;
        }
        // Still on Google or ident pages → keep waiting
      }

      if (ssoSuccess) {
        logger.done('auth', `Google SSO auto-login to ${provider} succeeded`);
        return { authenticated: true, method: 'google' };
      }

      logger.warn('auth', `Google SSO auto-login to ${provider} did not complete - manual login may be required`);
      return { authenticated: false, method: 'google', error: 'Google SSO login did not complete. Complete login in the browser, or switch to credentials in Settings > Providers.' };
    }

    // 5. Check for stored credentials
    const credentials = credentialsService.getCredentials(provider);
    if (!credentials?.password) {
      return { authenticated: false, method: 'credentials', error: 'No credentials stored. Log in via Settings > Providers.' };
    }

    // 6. Attempt auto-login with credentials
    logger.start('auth', `Auto-login to ${provider} with stored credentials`);
    const loginPage = await browserService.createPage();
    const username = credentials.email || credentials.username || '';
    const success = await scraper.performLogin(loginPage, username, credentials.password).catch(() => false);
    // Don't close the page - user may need to complete 2FA

    if (success) {
      logger.done('auth', `Auto-login to ${provider} succeeded`);
      return { authenticated: true, method: 'credentials' };
    }

    logger.error('auth', `Auto-login to ${provider} failed`);
    return { authenticated: false, method: 'credentials', error: 'Login failed. Check credentials or complete verification in the browser.' };
  },

  /**
   * Discover available trees for a provider
   */
  async discoverTrees(provider: BuiltInProvider): Promise<ProviderOperationResult<ProviderTreeInfo[]>> {
    return runProviderOperation(provider, 'discover-trees', async () => {
      const scraper = getScraper(provider);

      if (!browserService.isConnected()) {
        await browserService.connect();
      }

      if (!browserService.isConnected()) {
        throw new Error('Browser connection was not established');
      }

      const page = await browserService.getWorkerPage();
      return scraper.listTrees(page);
    });
  },

  /**
   * Open login page for a provider in the browser
   */
  async openLoginPage(provider: BuiltInProvider): Promise<{ url: string }> {
    const info = getProviderInfo(provider);

    if (!browserService.isConnected()) {
      await browserService.connect();
    }

    await browserService.createPage(info.loginUrl);

    return { url: info.loginUrl };
  },

  /**
   * Get scraper for a provider
   */
  getScraper(provider: BuiltInProvider) {
    return getScraper(provider);
  },

  /**
   * Get provider info/metadata
   */
  getProviderInfo(provider: BuiltInProvider) {
    return getProviderInfo(provider);
  },

  /**
   * List all provider info
   */
  listProviderInfo() {
    return listProviders().map(p => ({
      ...getProviderInfo(p),
      config: this.getConfig(p)
    }));
  }
};
