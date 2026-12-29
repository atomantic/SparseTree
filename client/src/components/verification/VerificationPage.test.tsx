import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VerificationItem, VerificationSavedDecision } from '@fsf/shared';
import { verificationApi } from '../../services/verification-api';
import { VerificationPage } from './VerificationPage';

vi.mock('../../services/verification-api', () => ({
  verificationApi: { next: vi.fn(), overview: vi.fn(), decide: vi.fn(), listDecisions: vi.fn(), clear: vi.fn() },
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

beforeEach(() => {
  vi.mocked(verificationApi.listDecisions).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('links a parent review to the child’s person page for removal', async () => {
  vi.mocked(verificationApi.next).mockResolvedValue({
    ...root,
    subject: { subjectType: 'parent_edge', personId: 'root', parentId: 'parent' },
    parent: { ...root.person, id: 'parent', name: 'Parent Person' },
  });
  openQueue();
  const remove = await screen.findByRole('link', { name: 'Remove this link on the person page' });
  expect(remove.getAttribute('href')).toBe('/person/db/root');
});

it('keeps skips in the current visit and resumes at the first undecided subject on reopening', async () => {
  vi.mocked(verificationApi.next).mockImplementation(async (_dbId, after) => after ? null : root);
  const { unmount } = openQueue();
  await screen.findByRole('heading', { name: 'Root Person' });
  const note = screen.getByRole('textbox', { name: 'Note (optional)' });
  fireEvent.keyDown(note, { key: '4' });
  expect(verificationApi.next).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window, { key: '4' });
  expect(verificationApi.next).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole('button', { name: /^Skip/ }), { key: '4' });
  await screen.findByRole('button', { name: 'Return to skipped subjects' });
  expect(verificationApi.next).toHaveBeenLastCalledWith('db', root.cursor, expect.any(AbortSignal));
  expect(verificationApi.decide).not.toHaveBeenCalled();

  unmount();
  openQueue();
  await screen.findByRole('heading', { name: 'Root Person' });
  expect(verificationApi.next).toHaveBeenLastCalledWith('db', undefined, expect.any(AbortSignal));
});

it('shows the PostgreSQL requirement and retries the queue after an outage', async () => {
  vi.mocked(verificationApi.next)
    .mockRejectedValueOnce(new Error('Guided verification requires PostgreSQL.'))
    .mockResolvedValueOnce(root);
  openQueue();
  expect((await screen.findByRole('alert')).textContent).toContain('requires PostgreSQL');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('heading', { name: 'Root Person' });
});

it('requests a consistent progress snapshot only when the progress panel opens', async () => {
  vi.mocked(verificationApi.next).mockResolvedValue(root);
  vi.mocked(verificationApi.overview).mockResolvedValue({
    item: root,
    progress: [{ generation: 0, decided: 0, total: 1 }],
  });
  openQueue();
  await screen.findByRole('heading', { name: 'Root Person' });
  expect(verificationApi.overview).not.toHaveBeenCalled();
  const panel = screen.getByText('Progress by generation').closest('details')!;
  panel.open = true;
  fireEvent(panel, new Event('toggle'));
  await screen.findByText('Generation 0 · 0 of 1 decided');
  expect(verificationApi.overview).toHaveBeenCalledWith('db', undefined, expect.any(AbortSignal));
});

it('keeps a note typed as soon as the subject appears', async () => {
  vi.mocked(verificationApi.next).mockResolvedValue(root);
  // findBy* lets pending effects run first; an observer types before they do.
  const appeared = new Promise<HTMLTextAreaElement>(resolve => {
    const observer = new MutationObserver(() => {
      const textarea = document.querySelector('textarea');
      if (!textarea) return;
      observer.disconnect();
      resolve(textarea);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  openQueue();
  const note = await appeared;
  fireEvent.change(note, { target: { value: 'Draft' } });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(note.value).toBe('Draft');
});

it('keeps the note when retrying reloads the same subject', async () => {
  vi.mocked(verificationApi.next).mockResolvedValue(root);
  vi.mocked(verificationApi.overview).mockRejectedValue(new Error('Connection lost'));
  openQueue();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Note (optional)' }), { target: { value: 'Draft' } });
  const panel = screen.getByText('Progress by generation').closest('details')!;
  panel.open = true;
  fireEvent(panel, new Event('toggle'));
  await screen.findByText('Connection lost');
  vi.mocked(verificationApi.overview).mockResolvedValue({ item: root, progress: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  const heading = await screen.findByRole('heading', { name: /^Review person/ });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note (optional)' }).value).toBe('Draft');
});

it('preserves the note on transient failure and reloads when the subject disappears', async () => {
  vi.mocked(verificationApi.next).mockResolvedValueOnce(root).mockResolvedValueOnce(null);
  vi.mocked(verificationApi.decide)
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockRejectedValueOnce(Object.assign(new Error('Removed'), { status: 404 }));
  openQueue();
  const note = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Note (optional)' });
  fireEvent.change(note, { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }));
  await screen.findByText('Connection lost');
  expect(note.value).toBe('Draft');
  fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }));
  await screen.findByText('This subject is no longer available. Your decision was not saved.');
  await screen.findByText('No subjects are awaiting verification.');
  expect(verificationApi.next).toHaveBeenCalledTimes(2);
});

it('shows saved decisions after reopening and returns cleared subjects to the queue', async () => {
  const rejected: VerificationSavedDecision = {
    decisionId: 'rejected-link',
    subject: { subjectType: 'parent_edge', personId: 'root', parentId: 'parent' },
    personName: 'Root Person',
    parentName: 'Other Person',
    decision: 'rejected',
    note: 'Conflicting birth dates',
    decidedAt: '2026-01-01T12:00:00.000Z',
  };
  let research: VerificationSavedDecision | undefined;
  vi.mocked(verificationApi.next).mockImplementation(async () => research ? null : root);
  vi.mocked(verificationApi.listDecisions).mockImplementation(async (_dbId, decision) => {
    if (decision === 'rejected') return [rejected];
    return decision === 'needs_research' && research ? [research] : [];
  });
  vi.mocked(verificationApi.decide).mockImplementation(async (_dbId, input) => {
    research = { ...rejected, decisionId: 'research', subject: root.subject, parentName: null, decision: input.decision, note: input.note ?? null };
    return null;
  });
  vi.mocked(verificationApi.clear).mockImplementation(async () => {
    research = undefined;
    return null;
  });

  const { unmount } = openQueue();
  const note = await screen.findByRole('textbox', { name: 'Note (optional)' });
  fireEvent.change(note, { target: { value: 'Find baptism' } });
  fireEvent.click(screen.getByRole('button', { name: /^Needs research/ }));
  await screen.findByText('Find baptism');
  unmount();

  openQueue();
  const savedNote = await screen.findByText('Find baptism');
  expect(savedNote.closest('li')?.querySelector('time')?.dateTime).toBe(rejected.decidedAt);
  const filter = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Decision' });
  expect(filter.value).toBe('needs_research');
  fireEvent.change(filter, { target: { value: 'rejected' } });
  await screen.findByText('Conflicting birth dates');
  expect(screen.getByRole('link', { name: 'Root Person' }).getAttribute('href')).toBe('/person/db/root');
  expect(screen.getByRole('link', { name: 'Parent Other Person' }).getAttribute('href')).toBe('/person/db/parent');

  fireEvent.change(filter, { target: { value: 'needs_research' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Review again for Root Person' }));
  expect(verificationApi.clear).toHaveBeenCalledWith('db', root.subject);
  await screen.findByRole('heading', { name: 'Root Person' });
  expect(screen.queryByText('Find baptism')).toBeNull();
});
