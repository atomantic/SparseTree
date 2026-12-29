import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GenealogyProvidersPage } from './GenealogyProviders';

const mocks = vi.hoisted(() => ({ refreshBrowser: vi.fn() }));
vi.mock('../hooks/useBrowserConnection', () => ({
  useBrowserConnection: () => ({
    browserStatus: { connected: false },
    isConnecting: false,
    isDisconnecting: false,
    isLaunching: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    launch: vi.fn(),
    refresh: mocks.refreshBrowser,
  }),
}));

const providers = ['familysearch', 'ancestry', 'wikitree', '23andme'].map(provider => ({
  provider,
  displayName: provider,
  loginUrl: 'https://example.test/login',
  treeUrlPattern: '',
  supportsMultipleTrees: false,
  rateLimitDefaults: { minDelayMs: 0, maxDelayMs: 0 },
  config: { enabled: true },
}));

beforeEach(() => {
  mocks.refreshBrowser.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubProviders(credentialsResponse: (provider: string) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async input => {
    const url = String(input);
    if (url === '/api/scrape-providers') {
      return Response.json({ success: true, data: { providers } });
    }
    const match = url.match(/^\/api\/scrape-providers\/([^/]+)\/credentials$/);
    if (match) return credentialsResponse(match[1]);
    throw new Error(`Unexpected request: ${url}`);
  }));
}

function renderPage() {
  return render(<MemoryRouter><GenealogyProvidersPage /></MemoryRouter>);
}

describe('Genealogy Providers page', () => {
  it('keeps other cards visible while credential checks are pending and hides 23andMe', async () => {
    let finishStatus!: (response: Response) => void;
    stubProviders(() => new Promise(resolve => { finishStatus = resolve; }));
    renderPage();

    expect(await screen.findByText('FamilySearch')).toBeTruthy();
    expect(screen.queryByText('23andMe')).toBeNull();

    await act(async () => {
      finishStatus(Response.json({ success: true, data: { hasCredentials: false } }));
    });
    await waitFor(() => expect(screen.queryByText('23andMe')).toBeNull());
  });

  it('keeps 23andMe credentials removable when status confirms they are saved', async () => {
    stubProviders(async provider => Response.json({
      success: true,
      data: { hasCredentials: provider === '23andme', autoLoginEnabled: false },
    }));
    renderPage();

    expect(await screen.findByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(screen.getByText('23andMe')).toBeTruthy();
  });

  it('hides 23andMe when credential status cannot be read', async () => {
    stubProviders(async () => Response.json({ success: false, error: 'Unavailable' }, { status: 503 }));
    renderPage();

    expect(await screen.findByText('FamilySearch')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('23andMe')).toBeNull());
  });
});
