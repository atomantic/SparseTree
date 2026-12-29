import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { AIProvidersPage } from './AIProviders';

const provider = {
  id: 'local',
  name: 'Local AI',
  type: 'api',
  enabled: true,
  endpoint: 'http://localhost:1234/v1',
  apiKey: 'existing-secret',
};

const run = {
  id: 'run-1',
  prompt: 'Hello',
  providerName: provider.name,
  startTime: '2026-12-29T00:00:00Z',
  success: null,
  error: null,
};

const fetchStub = vi.fn<typeof fetch>();
const getStatus = vi.fn();
const getOutput = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchStub);
  vi.spyOn(toast, 'success').mockReturnValue('success');
  getStatus.mockReset();
  getOutput.mockReset().mockImplementation(() => new Response('Prompt output'));
  fetchStub.mockImplementation(async (input, options) => {
    const method = options?.method ?? 'GET';
    switch (`${method} ${input}`) {
      case 'GET /api/providers':
        return Response.json({ providers: [provider], activeProvider: provider.id });
      case 'PUT /api/providers/local':
        return Response.json(provider);
      case 'GET /api/runs?limit=20':
        return Response.json({ runs: [], total: 0 });
      case 'POST /api/runs':
        return Response.json({ runId: run.id, status: 'started', metadata: run }, { status: 202 });
      case 'GET /api/runs/run-1':
        return getStatus(options?.signal);
      case 'GET /api/runs/run-1/output':
        return getOutput();
      case 'POST /api/runs/run-1/stop':
        return Response.json({ success: true });
      default:
        throw new Error(`Unexpected request: ${method} ${input}`);
    }
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderPage() {
  const view = render(<AIProvidersPage />);
  await act(async () => {});
  expect(screen.getByRole('heading', { name: provider.name })).toBeTruthy();
  return view;
}

async function executePrompt() {
  fireEvent.click(screen.getByRole('button', { name: 'Run Prompt' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'Hello' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Execute' })));
}

async function poll() {
  await act(async () => vi.advanceTimersByTimeAsync(1000));
}

describe('AI Providers page', () => {
  it('polls until the run finishes, reads output once, and re-enables Execute', async () => {
    getStatus
      .mockImplementationOnce(() => Response.json({ ...run, isActive: true }))
      .mockImplementationOnce(() => Response.json({ ...run, isActive: true }))
      .mockImplementationOnce(() => Response.json({ ...run, isActive: false, success: true }));

    await renderPage();
    await executePrompt();
    expect(fetchStub).toHaveBeenCalledWith('/api/runs', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ providerId: 'local', prompt: 'Hello' }),
    }));
    expect(getStatus).not.toHaveBeenCalled();
    await poll();
    await poll();
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Running…' }).disabled).toBe(true);
    expect(getOutput).not.toHaveBeenCalled();

    await poll();
    expect(screen.getByText('Prompt output')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Execute' }).disabled).toBe(false);
    await poll();
    expect(getStatus).toHaveBeenCalledTimes(3);
    expect(getOutput).toHaveBeenCalledTimes(1);
    expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/socket.io'))).toBe(false);
  });

  it('shows a failed run’s error and re-enables Execute', async () => {
    getStatus.mockImplementationOnce(() => Response.json({
      ...run, isActive: false, success: false, error: 'Model is unavailable',
    }));
    getOutput.mockImplementationOnce(() => new Response(''));

    await renderPage();
    await executePrompt();
    await poll();
    expect(screen.getByRole('alert').textContent).toBe('Model is unavailable');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Execute' }).disabled).toBe(false);
  });

  it('stops polling and aborts an in-flight request when leaving the page', async () => {
    let inFlight: AbortSignal | undefined;
    let finishRequest: ((response: Response) => void) | undefined;
    getStatus.mockImplementationOnce((signal: AbortSignal) => {
      inFlight = signal;
      return new Promise<Response>(resolve => { finishRequest = resolve; });
    });

    const { unmount } = await renderPage();
    await executePrompt();
    await poll();
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(inFlight?.aborted).toBe(false);

    unmount();
    expect(inFlight?.aborted).toBe(true);
    finishRequest?.(Response.json({ ...run, isActive: true }));
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(getOutput).not.toHaveBeenCalled();
  });

  it('keeps polling after Stop until the toolkit publishes the terminal result', async () => {
    getStatus
      .mockImplementationOnce(() => Response.json({ ...run, isActive: false }))
      .mockImplementationOnce(() => Response.json({
        ...run, isActive: false, success: false, error: 'Run was aborted',
      }));

    await renderPage();
    await executePrompt();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(fetchStub).toHaveBeenCalledWith('/api/runs/run-1/stop', expect.objectContaining({ method: 'POST' }));
    await poll();
    expect(getOutput).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Running…' }).disabled).toBe(true);

    await poll();
    expect(screen.getByRole('alert').textContent).toBe('Run was aborted');
    expect(getOutput).toHaveBeenCalledOnce();
  });

  it('saves an edited provider without sending its untouched API key', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit Provider' }));
    expect(dialog.getByLabelText<HTMLInputElement>('API key').value).toBe('');
    fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), { target: { value: 'Renamed AI' } });
    await act(async () => fireEvent.click(dialog.getByRole('button', { name: 'Save Provider' })));

    const update = fetchStub.mock.calls.find(([url, init]) => url === '/api/providers/local' && init?.method === 'PUT');
    expect(update).toBeDefined();
    const input = JSON.parse(String(update?.[1]?.body));
    expect(input).toMatchObject({ name: 'Renamed AI', endpoint: provider.endpoint, enabled: true });
    expect(input).not.toHaveProperty('apiKey');
  });
});
