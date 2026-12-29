import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  providerService: {
    checkSession: vi.fn(),
    ensureAuthenticated: vi.fn(),
  },
}));

vi.mock('../../../server/src/services/provider.service.ts', () => ({
  providerService: mocks.providerService,
}));

vi.mock('../../../server/src/services/browser.service.ts', () => ({
  browserService: {},
}));

vi.mock('../../../server/src/services/credentials.service.ts', () => ({
  credentialsService: {},
}));

const { providerRouter } = await import('../../../server/src/routes/provider.routes.ts');

const app = createServerApp();
app.use(jsonBody());
app.use('/api/scrape-providers', providerRouter);

const failure = (operation: 'check-session', message: string) => ({
  success: false as const,
  error: {
    code: 'PROVIDER_OPERATION_FAILED' as const,
    provider: 'familysearch' as const,
    operation,
    message,
  },
});

describe('Provider routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows the explicit Login Now request to sign in with auto-login disabled', async () => {
    mocks.providerService.ensureAuthenticated.mockResolvedValue({ authenticated: true });

    const response = await request(app)
      .post('/api/scrape-providers/familysearch/auto-login')
      .expect(200);

    expect(mocks.providerService.ensureAuthenticated).toHaveBeenCalledWith('familysearch', { manualLogin: true });
    expect(response.body).toEqual({ success: true, data: { loggedIn: true } });
  });

  it('returns a successful logged-out session only when it was verified', async () => {
    mocks.providerService.checkSession.mockResolvedValue({
      success: true,
      data: {
        provider: 'familysearch',
        loggedIn: false,
        lastChecked: '2026-08-30T00:00:00.000Z',
      },
    });

    const response = await request(app)
      .post('/api/scrape-providers/familysearch/check-session')
      .expect(200);

    expect(response.body).toEqual({
      success: true,
      data: {
        provider: 'familysearch',
        loggedIn: false,
        lastChecked: '2026-08-30T00:00:00.000Z',
      },
    });
  });

  it('returns a non-2xx error envelope for an operational session failure', async () => {
    mocks.providerService.checkSession.mockResolvedValue(
      failure('check-session', 'CDP refused connection')
    );

    const response = await request(app)
      .post('/api/scrape-providers/familysearch/check-session')
      .expect(503);

    expect(response.body).toEqual({
      success: false,
      error: 'CDP refused connection',
      details: {
        code: 'PROVIDER_OPERATION_FAILED',
        provider: 'familysearch',
        operation: 'check-session',
        message: 'CDP refused connection',
      },
    });
  });

});
