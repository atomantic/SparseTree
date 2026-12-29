import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AuditPage } from './AuditPage';

vi.mock('./AuditTreeView', () => ({ AuditTreeView: ({ onPersonIssuesClick }: { onPersonIssuesClick: (id: string, name: string) => void }) => <button onClick={() => onPersonIssuesClick('person-1', 'Ada')}>Person badge</button> }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('uses the started run for pause and cancel, then refreshes controls after pause and resume', async () => {
  const runningRun = { runId: 'run-123', status: 'running' } as never;
  const pausedRun = { runId: 'run-123', status: 'paused' } as never;
  let resolveStartRuns!: (runs: never[]) => void;
  let resolveResumeRuns!: (runs: never[]) => void;
  const startRunLoad = new Promise<never[]>(resolve => { resolveStartRuns = resolve; });
  const resumeRunLoad = new Promise<never[]>(resolve => { resolveResumeRuns = resolve; });
  const runs = vi.spyOn(api, 'getAuditRuns')
    .mockResolvedValueOnce([])
    .mockImplementationOnce(() => startRunLoad)
    .mockResolvedValueOnce([pausedRun])
    .mockImplementationOnce(() => resumeRunLoad);
  vi.spyOn(api, 'getDatabase').mockResolvedValue({ id: 'db', rootName: 'Tree' } as never);
  vi.spyOn(api, 'getAuditConfig').mockResolvedValue({ depthLimit: null } as never);
  vi.spyOn(api, 'getAuditCounts').mockResolvedValue({ openIssues: 0, acceptedIssues: 0, changes: 0 });
  vi.spyOn(api, 'getAuditIssues').mockResolvedValue([] as never);
  const start = vi.spyOn(api, 'startAudit').mockResolvedValue({} as never);
  const pause = vi.spyOn(api, 'pauseAudit').mockResolvedValue({} as never);
  const resume = vi.spyOn(api, 'resumeAudit').mockResolvedValue({} as never);
  const cancel = vi.spyOn(api, 'cancelAudit').mockResolvedValue({} as never);
  const eventSources: Array<{ onmessage?: (event: MessageEvent) => void; close: () => void }> = [];
  vi.stubGlobal('EventSource', class {
    onmessage?: (event: MessageEvent) => void;
    close() {}
    constructor() { eventSources.push(this); }
  });

  render(
    <MemoryRouter initialEntries={['/db/db/audit/tree']}>
      <Routes><Route path="/db/:dbId/audit/:tab" element={<AuditPage />} /></Routes>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Start Audit' }));
  await vi.waitFor(() => expect(runs).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  resolveStartRuns([runningRun]);
  await screen.findByRole('button', { name: 'Pause' });
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(start).toHaveBeenCalledWith('db', {});
  expect(pause).toHaveBeenCalledWith('db', 'run-123');
  expect(cancel).toHaveBeenCalledWith('db', 'run-123');

  eventSources[0].onmessage?.({ data: JSON.stringify({ type: 'paused' }) } as MessageEvent);
  await screen.findByRole('button', { name: 'Resume' });
  expect(screen.queryByRole('button', { name: 'Start Audit' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  await vi.waitFor(() => expect(runs).toHaveBeenCalledTimes(4));
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  resolveResumeRuns([runningRun]);
  await screen.findByRole('button', { name: 'Pause' });
  expect(resume).toHaveBeenCalledWith('db', 'run-123');
  expect(runs).toHaveBeenCalledTimes(4);
});

it('offers the depth limit and current filters while displaying a legacy finding as text', async () => {
  vi.spyOn(api, 'getAuditRuns').mockResolvedValue([]);
  vi.spyOn(api, 'getAuditCounts').mockResolvedValue({ openIssues: 0, acceptedIssues: 0, changes: 0 });
  vi.spyOn(api, 'getDatabase').mockResolvedValue({ id: 'db', rootName: 'Tree' } as never);
  vi.spyOn(api, 'getAuditConfig').mockResolvedValue({ depthLimit: null, checksEnabled: [], batchSize: 50 });
  vi.spyOn(api, 'getAuditIssues').mockResolvedValue([{
    issueId: 'legacy', runId: 'run-123', personId: 'person', issueType: 'unlinked_provider',
    severity: 'hint', description: 'Historical coverage finding', currentValue: 'familysearch',
    suggestedValue: 'ancestry', suggestedSource: 'ancestry', status: 'open', resolvedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
  }]);
  const start = vi.spyOn(api, 'startAudit').mockResolvedValue({} as never);
  vi.stubGlobal('EventSource', class { close() {} });

  render(
    <MemoryRouter initialEntries={['/db/db/audit/issues']}>
      <Routes><Route path="/db/:dbId/audit/:tab" element={<AuditPage />} /></Routes>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Config' }));
  const depth = screen.getByRole('spinbutton', { name: 'Depth Limit' });
  fireEvent.change(depth, { target: { value: '7' } });
  expect(screen.queryByText('Auto Accept')).toBeNull();
  expect(screen.queryByText('Batch Size')).toBeNull();

  expect(await screen.findByText('unlinked_provider')).toBeDefined();
  expect(screen.queryByRole('option', { name: 'Unlinked Provider' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Auto Applied' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Hint' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Apply Fix' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Start Audit' }));
  expect(start).toHaveBeenCalledWith('db', { depthLimit: 7 });
});

it('filters a badge selection by person and clears the filter', async () => {
  vi.spyOn(api, 'getAuditRuns').mockResolvedValue([]);
  vi.spyOn(api, 'getAuditCounts').mockResolvedValue({ openIssues: 0, acceptedIssues: 0, changes: 0 });
  vi.spyOn(api, 'getDatabase').mockResolvedValue({ id: 'db', rootName: 'Tree' } as never);
  vi.spyOn(api, 'getAuditConfig').mockResolvedValue({ depthLimit: null } as never);
  const getIssues = vi.spyOn(api, 'getAuditIssues').mockResolvedValue([]);
  render(<MemoryRouter initialEntries={['/db/db/audit/tree']}><Routes><Route path="/db/:dbId/audit/:tab" element={<AuditPage />} /></Routes></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Person badge' }));
  expect(await screen.findByText('Issues for Ada')).toBeDefined();
  await vi.waitFor(() => expect(getIssues).toHaveBeenLastCalledWith('db', { status: 'open', personId: 'person-1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear person filter' }));
  await vi.waitFor(() => expect(getIssues).toHaveBeenLastCalledWith('db', { status: 'open' }));
  expect(screen.queryByText('Issues for Ada')).toBeNull();
});

it('loads authoritative summary counts on the tree tab and keeps them independent of issue filters', async () => {
  vi.spyOn(api, 'getAuditRuns').mockResolvedValue([{ runId: 'run', status: 'completed' } as never]);
  vi.spyOn(api, 'getDatabase').mockResolvedValue({ id: 'db', rootName: 'Tree' } as never);
  vi.spyOn(api, 'getAuditConfig').mockResolvedValue({ depthLimit: null } as never);
  const counts = vi.spyOn(api, 'getAuditCounts').mockResolvedValue({ openIssues: 7, acceptedIssues: 3, changes: 2 });
  vi.spyOn(api, 'getAuditIssues').mockResolvedValue([]);
  render(<MemoryRouter initialEntries={['/db/db/audit/tree']}><Routes><Route path="/db/:dbId/audit/:tab" element={<AuditPage />} /></Routes></MemoryRouter>);

  expect(await screen.findByText('7')).toBeDefined();
  expect(screen.getByText('3')).toBeDefined();
  expect(screen.getByText('2')).toBeDefined();
  expect(counts).toHaveBeenCalledWith('db');
  fireEvent.click(screen.getByRole('button', { name: 'Issues' }));
  expect(await screen.findByRole('combobox', { name: 'Filter audit issues by status' })).toBeDefined();
  expect(screen.getByText('7')).toBeDefined();
  expect(screen.getByText('3')).toBeDefined();
});
