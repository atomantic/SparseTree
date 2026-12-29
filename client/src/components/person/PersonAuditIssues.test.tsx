import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { PersonAuditIssues } from './PersonAuditIssues';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('requests issues once for the selected person', async () => {
  const getIssues = vi.spyOn(api, 'getAuditIssues').mockResolvedValue([]);
  render(<PersonAuditIssues dbId="db" personId="person-1" />);
  await vi.waitFor(() => expect(getIssues).toHaveBeenCalledTimes(1));
  expect(getIssues).toHaveBeenCalledWith('db', { personId: 'person-1' });
});
