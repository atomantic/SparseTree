-- Keep the oldest open finding and every saved decision. The issue ID breaks
-- ties when findings were written with the same timestamp.
WITH ordered_findings AS (
    SELECT issue.issue_id, issue.status, ROW_NUMBER() OVER (
        PARTITION BY run.db_id, issue.person_id, issue.issue_type, issue.description
        ORDER BY issue.created_at, issue.issue_id
    ) AS finding_order
    FROM audit_issue issue
    JOIN audit_run run ON run.run_id = issue.run_id
    WHERE issue.status IN ('open', 'rejected')
       OR (issue.status = 'accepted' AND issue.suggested_value IS NULL)
)
DELETE FROM audit_issue issue
USING ordered_findings finding
WHERE issue.issue_id = finding.issue_id
  AND finding.status = 'open'
  AND finding.finding_order > 1;

CREATE INDEX idx_audit_issue_repeat_lookup
    ON audit_issue(person_id, issue_type, run_id)
    WHERE status IN ('open', 'rejected')
       OR (status = 'accepted' AND suggested_value IS NULL);
