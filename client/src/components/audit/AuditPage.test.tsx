import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { AuditPage } from './AuditPage';

vi.mock('./AuditTreeView', () => ({ AuditTreeView: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('uses the started run for pause and cancel, then refreshes controls after pause and resume', async () => {
  const runningRun = { runId: 'run-123', status: 'running' } as never;
  const pausedRun = { runId: 'run-123', status: 'paused' } as never;
  const runs = vi.spyOn(api, 'getAuditRuns')
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([runningRun])
    .mockResolvedValueOnce([pausedRun])
    .mockResolvedValueOnce([runningRun]);
  vi.spyOn(api, 'getDatabase').mockResolvedValue({ id: 'db', rootName: 'Tree' } as never);
  vi.spyOn(api, 'getAuditConfig').mockResolvedValue({ depthLimit: null } as never);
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
  await screen.findByRole('button', { name: 'Pause' });
  expect(resume).toHaveBeenCalledWith('db', 'run-123');
  expect(runs).toHaveBeenCalledTimes(4);
});
