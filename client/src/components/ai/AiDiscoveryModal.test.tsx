import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AiDiscoveryModal } from './AiDiscoveryModal';

vi.mock('../../services/api', () => ({
  api: {
    getDismissedCandidates: vi.fn(), restoreDismissed: vi.fn(), clearDismissed: vi.fn(),
    quickDiscovery: vi.fn(), dismissDiscoveryCandidate: vi.fn(), dismissDiscoveryBatch: vi.fn(), applyDiscoveryBatch: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn() } }));

const dismissed = [
  { personId: 'person-1', name: 'Ada Person', aiReason: 'Invented a useful device', aiTags: ['inventor'], dismissedAt: '2026-01-02T00:00:00.000Z' },
  { personId: 'person-2', name: 'Bea Person', aiReason: 'Crossed an ocean', aiTags: [], dismissedAt: '2026-01-03T00:00:00.000Z' },
];

function openModal() {
  return render(<MemoryRouter><AiDiscoveryModal dbId="tree" onClose={vi.fn()} onComplete={vi.fn()} /></MemoryRouter>);
}

beforeEach(() => {
  vi.mocked(api.getDismissedCandidates).mockResolvedValue({ dismissed, count: dismissed.length });
  vi.mocked(api.restoreDismissed).mockResolvedValue({ success: true });
  vi.mocked(api.clearDismissed).mockResolvedValue({ cleared: dismissed.length });
});

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('AI discovery dismissed suggestions', () => {
  it('shows the count, reason, date, and restores one candidate with an updated count', async () => {
    vi.mocked(api.getDismissedCandidates)
      .mockResolvedValueOnce({ dismissed, count: 2 })
      .mockResolvedValueOnce({ dismissed: [dismissed[1]], count: 1 });
    openModal();
    expect(await screen.findByText('2 dismissed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View dismissed' }));
    expect(await screen.findByRole('link', { name: 'Ada Person' })).toBeTruthy();
    expect(screen.getByText('Invented a useful device')).toBeTruthy();
    expect(screen.getByText('1/2/2026')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Restore' })[0]);
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Ada Person' })).toBeNull());
    expect(screen.getByText('1 dismissed')).toBeTruthy();
    expect(api.restoreDismissed).toHaveBeenCalledWith('tree', 'person-1');
  });

  it('requires confirmation before restoring all and leaves the list intact when the request fails', async () => {
    vi.mocked(api.clearDismissed).mockRejectedValueOnce(new Error('Offline'));
    openModal();
    await screen.findByText('2 dismissed');
    fireEvent.click(screen.getByRole('button', { name: 'View dismissed' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore all' }));
    expect(api.clearDismissed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm restore all' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Failed to restore all suggestions: Offline');
    expect(screen.getByRole('link', { name: 'Ada Person' })).toBeTruthy();
    expect(screen.getByText('2 dismissed')).toBeTruthy();
  });

  it('empties the dismissed list after confirming restore all', async () => {
    vi.mocked(api.getDismissedCandidates)
      .mockResolvedValueOnce({ dismissed, count: 2 })
      .mockResolvedValueOnce({ dismissed: [], count: 0 });
    openModal();
    await screen.findByText('2 dismissed');
    fireEvent.click(screen.getByRole('button', { name: 'View dismissed' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm restore all' }));
    await waitFor(() => expect(api.clearDismissed).toHaveBeenCalledWith('tree'));
    await waitFor(() => expect(screen.queryByText('2 dismissed')).toBeNull());
    expect(screen.queryByRole('link', { name: 'Ada Person' })).toBeNull();
  });

  it('shows and retries a failed dismissed-list read', async () => {
    vi.mocked(api.getDismissedCandidates)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ dismissed, count: dismissed.length });
    openModal();
    expect(await screen.findByText('Could not load dismissed suggestions: Offline')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('2 dismissed')).toBeTruthy();
    expect(api.getDismissedCandidates).toHaveBeenCalledTimes(2);
  });

  it('updates the dismissed count after dismissing a discovered candidate', async () => {
    const candidate = {
      personId: 'person-3', name: 'Cy Person', lifespan: '1800–1880', whyInteresting: 'A remarkable life',
      suggestedTags: ['pioneer'], confidence: 'medium' as const,
    };
    vi.mocked(api.getDismissedCandidates)
      .mockResolvedValueOnce({ dismissed, count: 2 })
      .mockResolvedValueOnce({ dismissed: [...dismissed, { ...dismissed[0], personId: 'person-3', name: 'Cy Person' }], count: 3 });
    vi.mocked(api.quickDiscovery).mockResolvedValue({ dbId: 'tree', candidates: [candidate], totalAnalyzed: 1, runId: 'run' });
    vi.mocked(api.dismissDiscoveryCandidate).mockResolvedValue({ success: true });
    openModal();
    await screen.findByText('2 dismissed');
    fireEvent.click(screen.getByRole('button', { name: 'Start Discovery' }));
    await screen.findByRole('link', { name: 'Cy Person' });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Cy Person' }));
    await screen.findByText(/All 1 candidates have been dismissed/);
    fireEvent.click(screen.getByRole('button', { name: 'Run Again' }));
    expect(await screen.findByText('3 dismissed')).toBeTruthy();
  });
});
