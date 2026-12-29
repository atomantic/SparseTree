import { createRouter, type Request, type Response } from '../lib/http.ts';
import type { BuiltInProvider, ProviderCredentials, AutoLoginMethod } from '@fsf/shared';
import { providerService } from '../services/provider.service.ts';
import { browserService } from '../services/browser.service.ts';
import { credentialsService } from '../services/credentials.service.ts';
import { asyncHandler } from '../utils/asyncHandler.ts';

const router = createRouter();

/**
 * List all providers with their configs and session status
 */
router.get('/', async (_req: Request, res: Response) => {
  const registry = providerService.getAllConfigs();
  const providerInfo = providerService.listProviderInfo();

  res.json({
    success: true,
    data: {
      providers: providerInfo,
      registry,
      browserConnected: browserService.isConnected()
    }
  });
});

/**
 * Get single provider config and info
 */
router.get('/:provider', (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };

  const config = providerService.getConfig(provider);
  const info = providerService.getProviderInfo(provider);

  if (!config) {
    res.status(404).json({ success: false, error: `Provider ${provider} not found` });
    return;
  }

  res.json({
    success: true,
    data: { config, info }
  });
});

/**
 * Check browser login session for provider
 */
router.post('/:provider/check-session', async (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };

  const result = await providerService.checkSession(provider);
  if (!result.success) {
    res.status(503).json({
      success: false,
      error: result.error.message,
      details: result.error
    });
    return;
  }

  res.json({ success: true, data: result.data });
});

/**
 * Open login page in browser
 */
router.post('/:provider/login', async (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };

  const result = await providerService.openLoginPage(provider)
    .catch(err => ({ error: err.message }));

  if ('error' in result) {
    res.status(500).json({ success: false, error: result.error });
    return;
  }

  res.json({ success: true, data: result });
});

/**
 * Save credentials for a provider
 */
router.post('/:provider/credentials', (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };
  const { email, username, password } = req.body as ProviderCredentials;

  if (!password) {
    res.status(400).json({ success: false, error: 'Password is required' });
    return;
  }

  credentialsService.saveCredentials(provider, { email, username, password });

  const config = providerService.getConfig(provider);
  // If no method was set, default to credentials when saving credentials
  if (!config.autoLoginMethod) {
    config.autoLoginMethod = 'credentials';
    credentialsService.setAutoLoginMethod(provider, 'credentials');
  }
  providerService.saveConfig(config);

  res.json({
    success: true,
    data: credentialsService.getCredentialsStatus(provider, config.autoLoginEnabled ?? false, config.autoLoginMethod)
  });
});

/**
 * Get credentials status for a provider (no password returned)
 */
router.get('/:provider/credentials', (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };
  const config = providerService.getConfig(provider);

  res.json({
    success: true,
    data: credentialsService.getCredentialsStatus(provider, config.autoLoginEnabled ?? false, config.autoLoginMethod)
  });
});

/**
 * Delete credentials for a provider
 */
router.delete('/:provider/credentials', (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };

  credentialsService.deleteCredentials(provider);

  // Update provider config - disable auto-login if it was using credentials
  const config = providerService.getConfig(provider);
  if (config.autoLoginMethod === 'credentials') {
    config.autoLoginEnabled = false;
    config.autoLoginMethod = undefined;
  }
  providerService.saveConfig(config);

  res.json({ success: true, data: { deleted: true } });
});

/**
 * Toggle auto-login for a provider
 */
router.post('/:provider/toggle-auto-login', (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };
  const { enabled, method } = req.body as { enabled: boolean; method?: AutoLoginMethod };

  // Validate method if provided
  const validMethods: AutoLoginMethod[] = ['credentials', 'google'];
  if (method && !validMethods.includes(method)) {
    res.status(400).json({ success: false, error: `Invalid login method: ${method}` });
    return;
  }

  // Google login is only available for FamilySearch
  if (method === 'google' && provider !== 'familysearch') {
    res.status(400).json({ success: false, error: 'Google login is only available for FamilySearch' });
    return;
  }

  // Check if credentials exist when using credentials method
  const loginMethod = method || credentialsService.getAutoLoginMethod(provider) || 'credentials';
  if (enabled && loginMethod === 'credentials' && !credentialsService.hasCredentials(provider)) {
    res.status(400).json({ success: false, error: 'Cannot enable auto-login without credentials' });
    return;
  }

  // Save the login method if specified
  if (method) {
    credentialsService.setAutoLoginMethod(provider, method);
  }

  const config = providerService.getConfig(provider);
  config.autoLoginEnabled = enabled;
  config.autoLoginMethod = loginMethod;
  const saved = providerService.saveConfig(config);

  res.json({ success: true, data: saved });
});

/**
 * Trigger manual auto-login attempt
 */
router.post('/:provider/auto-login', asyncHandler(async (req: Request, res: Response) => {
  const { provider } = req.params as { provider: BuiltInProvider };

  const authResult = await providerService.ensureAuthenticated(provider, { manualLogin: true });

  if (authResult.authenticated) {
    res.json({ success: true, data: { loggedIn: true, alreadyLoggedIn: authResult.alreadyLoggedIn } });
    return;
  }

  // Google SSO page is already open from ensureAuthenticated - tell user to complete in browser
  if (authResult.method === 'google') {
    res.json({ success: false, data: { loggedIn: false, googleLoginOpened: true }, error: authResult.error });
    return;
  }

  // Credentials or other failure
  res.json({ success: false, error: authResult.error || 'Login failed' });
}));

export const providerRouter = router;
