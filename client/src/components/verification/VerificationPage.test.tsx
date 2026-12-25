import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { VerificationItem } from '@fsf/shared';
import { verificationApi } from '../../services/verification-api';
import { VerificationPage } from './VerificationPage';

vi.mock('../../services/verification-api', () => ({
  verificationApi: { overview: vi.fn(), decide: vi.fn() },
}));

const root: VerificationItem = {
  subject: { subjectType: 'person', personId: 'root' },
  generation: 0,
  cursor: 'root-cursor',
  person: { id: 'root', name: 'Root Person', lifespan: '', gender: 'unknown', living: false, parents: [], children: [] },
  relatives: [],
  issues: [],
};

function openQueue() {
  return render(
    <MemoryRouter initialEntries={['/verify/db']}>
      <Routes><Route path="/verify/:dbId" element={<VerificationPage />} /></Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('keeps skips in the current visit and resumes at the first undecided subject on reopening', async () => {
  vi.mocked(verificationApi.overview).mockImplementation(async (_dbId, after) => ({
    item: after ? null : root,
    progress: [{ generation: 0, decided: 0, total: 1 }],
  }));
  const { unmount } = openQueue();
  await screen.findByRole('heading', { name: 'Root Person' });
  const note = screen.getByRole('textbox', { name: 'Note (optional)' });
  fireEvent.keyDown(note, { key: '4' });
  expect(verificationApi.overview).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window, { key: '4' });
  expect(verificationApi.overview).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole('button', { name: /^Skip/ }), { key: '4' });
  await screen.findByRole('button', { name: 'Return to skipped subjects' });
  expect(verificationApi.overview).toHaveBeenLastCalledWith('db', root.cursor, expect.any(AbortSignal));
  expect(verificationApi.decide).not.toHaveBeenCalled();

  unmount();
  openQueue();
  await screen.findByRole('heading', { name: 'Root Person' });
  expect(verificationApi.overview).toHaveBeenLastCalledWith('db', undefined, expect.any(AbortSignal));
});

it('shows the PostgreSQL requirement and retries the queue after an outage', async () => {
  vi.mocked(verificationApi.overview)
    .mockRejectedValueOnce(new Error('Guided verification requires PostgreSQL.'))
    .mockResolvedValueOnce({ item: root, progress: [] });
  openQueue();
  expect((await screen.findByRole('alert')).textContent).toContain('requires PostgreSQL');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('heading', { name: 'Root Person' });
});
