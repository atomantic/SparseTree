import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from '../../lib/router';
import { afterEach, expect, it, vi } from 'vitest';
import type { IndexerStatus } from '@fsf/shared';
import { SidebarProvider } from '../../context/SidebarContext';
import { api } from '../../services/api';
import { IndexerPage } from './IndexerPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps Start disabled during shutdown and shows idle when the job stops', async () => {
  const streams = new Map<string, EventTarget>();
  vi.stubGlobal('EventSource', class extends EventTarget {
    constructor(url: string) {
      super();
      streams.set(url, this);
    }

    close() {}
  });

  let status: IndexerStatus = { status: 'running', jobId: 'job-1', rootId: 'TEST-001' };
  vi.spyOn(api, 'getIndexerStatus').mockImplementation(async () => status);
  vi.spyOn(api, 'stopIndexing').mockImplementation(async () => {
    status = { ...status, status: 'stopping' };
  });
  vi.spyOn(api, 'getBrowserStatus').mockResolvedValue({
    connected: true,
    cdpUrl: 'http://localhost:9920',
    cdpPort: 9920,
    pageCount: 0,
    pages: [],
    familySearchLoggedIn: true,
    browserProcessRunning: true,
    autoConnect: false,
    browserSource: 'own',
  });
  vi.spyOn(api, 'listDatabases').mockResolvedValue([]);

  render(
    <MemoryRouter initialEntries={['/indexer?rootId=TEST-001']}>
      <SidebarProvider>
        <IndexerPage />
      </SidebarProvider>
    </MemoryRouter>
  );

  const requestStop = await screen.findByRole('button', { name: 'Stop Indexing' });
  await act(async () => {
    fireEvent.click(requestStop);
  });
  const stopButton = await screen.findByRole<HTMLButtonElement>('button', { name: 'Stopping...' });
  const startButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Start Indexing' });
  expect(stopButton.disabled).toBe(true);
  expect(startButton.disabled).toBe(true);

  status = { status: 'idle', jobId: null };
  const indexerStream = streams.get('/api/indexer/events')!;
  await act(async () => {
    indexerStream.dispatchEvent(new MessageEvent('stopped'));
  });

  expect(screen.getByText('idle')).toBeTruthy();
  expect(screen.queryByText(/^completed$/i)).toBeNull();
  expect(startButton.disabled).toBe(false);
});
