import { expect, it, vi } from 'vitest';
import { createAuditPersistence } from '../../../server/src/services/audit-persistence.js';

it('counts all tree issues by status and applied changes in SQL', async () => {
  const queryOne = vi.fn()
    .mockResolvedValueOnce({ db_id: 'internal-db' })
    .mockResolvedValueOnce({ open_issues: 7, accepted_issues: 3, changes: 2 });
  const persistence = createAuditPersistence({ queryOne } as never);

  await expect(persistence.getCounts('root-id')).resolves.toEqual({ openIssues: 7, acceptedIssues: 3, changes: 2 });
  expect(queryOne).toHaveBeenCalledTimes(2);
  expect(queryOne.mock.calls[1][0]).toContain("COUNT(*) FILTER (WHERE ai.status = 'open')");
  expect(queryOne.mock.calls[1][0]).toContain("COUNT(*) FILTER (WHERE ai.status = 'accepted')");
  expect(queryOne.mock.calls[1][0]).toContain('FROM audit_change ac');
  expect(queryOne.mock.calls[1][1]).toEqual({ dbId: 'internal-db' });
});
