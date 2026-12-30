import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import type { AuditIssue } from '@fsf/shared';
import { PersonAuditIssues } from './PersonAuditIssues';

const issue = (issueId: string, description: string): AuditIssue => ({
  issueId,
  runId: 'run',
  personId: 'person-1',
  issueType: 'name_mismatch',
  severity: 'warning',
  description,
  currentValue: null,
  suggestedValue: null,
  suggestedSource: null,
  status: 'open',
  resolvedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('requests issues once for the selected person', async () => {
  const getIssues = vi.spyOn(api, 'getAuditIssues').mockResolvedValue([]);
  render(<PersonAuditIssues dbId="db" personId="person-1" />);
  await vi.waitFor(() => expect(getIssues).toHaveBeenCalledTimes(1));
  expect(getIssues).toHaveBeenCalledWith('db', { personId: 'person-1' });
});

it('renders no loading card while the first load is pending', async () => {
  const getIssues = vi.spyOn(api, 'getAuditIssues').mockReturnValue(new Promise(() => {}));
  const { container } = render(<PersonAuditIssues dbId="db" personId="person-1" />);
  await vi.waitFor(() => expect(getIssues).toHaveBeenCalledTimes(1));
  expect(container.innerHTML).toBe('');
  expect(screen.queryByText(/Loading audit issues/)).toBeNull();
});

it('keeps the list visible during a refetch after an action', async () => {
  const getIssues = vi.spyOn(api, 'getAuditIssues')
    .mockResolvedValueOnce([issue('issue-aaaaaa', 'Name differs from source')])
    .mockReturnValueOnce(new Promise(() => {}));
  vi.spyOn(api, 'acceptAuditIssue').mockResolvedValue(undefined as never);
  render(<PersonAuditIssues dbId="db" personId="person-1" />);
  fireEvent.click(await screen.findByRole('button', { name: /^Dismiss/ }));
  await vi.waitFor(() => expect(getIssues).toHaveBeenCalledTimes(2));
  expect(screen.getByText('Name differs from source')).toBeTruthy();
});

it('ignores a late response for the previous person', async () => {
  let resolveFirst: (value: AuditIssue[]) => void = () => {};
  vi.spyOn(api, 'getAuditIssues')
    .mockImplementationOnce(() => new Promise<AuditIssue[]>(resolve => { resolveFirst = resolve; }))
    .mockResolvedValueOnce([issue('issue-bbbbbb', 'Issue for person two')]);
  const { rerender } = render(<PersonAuditIssues dbId="db" personId="person-1" />);
  rerender(<PersonAuditIssues dbId="db" personId="person-2" />);
  expect(await screen.findByText('Issue for person two')).toBeTruthy();

  await act(async () => { resolveFirst([issue('issue-aaaaaa', 'Issue for person one')]); });
  expect(screen.queryByText('Issue for person one')).toBeNull();
  expect(screen.getByText('Issue for person two')).toBeTruthy();
});
