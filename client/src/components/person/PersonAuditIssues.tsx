/**
 * Person Audit Issues Panel
 *
 * Shows audit issues for a specific person on their detail page.
 * Allows accept/reject/dismiss directly from the person context.
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Info,
  HelpCircle,
  Check,
  Loader2,
  Scan,
} from '../../lib/icons';
import toast from '../../lib/toast';
import { api } from '../../services/api';
import type { AuditIssue, AuditIssueSeverity } from '@fsf/shared';

const SEVERITY_ICONS: Record<AuditIssueSeverity, typeof AlertCircle> = {
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
  hint: HelpCircle,
};

const SEVERITY_COLORS: Record<AuditIssueSeverity, string> = {
  error: 'text-app-error dark:text-red-500',
  warning: 'text-app-warning dark:text-yellow-500',
  info: 'text-app-accent',
  hint: 'text-app-text-muted',
};

const SEVERITY_BG: Record<AuditIssueSeverity, string> = {
  error: 'bg-red-500/10 border-red-500/30',
  warning: 'bg-yellow-500/10 border-yellow-500/30',
  info: 'bg-blue-400/10 border-blue-400/30',
  hint: 'bg-gray-500/10 border-gray-500/30',
};

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-yellow-500/20 text-app-warning dark:text-yellow-400',
  accepted: 'bg-green-500/20 text-app-success dark:text-green-400',
  rejected: 'bg-red-500/20 text-app-error dark:text-red-400',
};

const ISSUE_TYPE_LABELS: Record<string, string> = {
  impossible_date: 'Impossible Date',
  parent_age_conflict: 'Parent Age Conflict',
  placeholder_name: 'Placeholder Name',
  missing_gender: 'Missing Gender',
  date_mismatch: 'Date Mismatch',
  place_mismatch: 'Place Mismatch',
  name_mismatch: 'Name Mismatch',
  missing_parents: 'Missing Parents',
  orphaned_edge: 'Orphaned Edge',
  duplicate_suspect: 'Duplicate Suspect',
};

interface PersonAuditIssuesProps {
  dbId: string;
  personId: string;
}

export function PersonAuditIssues({ dbId, personId }: PersonAuditIssuesProps) {
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const requestRef = useRef(0);

  // Only the newest request may write; a person change or unmount invalidates older responses.
  const loadIssues = useCallback(() => {
    const requestId = ++requestRef.current;
    const isCurrent = () => requestRef.current === requestId;
    api.getAuditIssues(dbId, { personId })
      .then(next => { if (isCurrent()) setIssues(next); })
      .catch(() => { if (isCurrent()) setIssues([]); });
  }, [dbId, personId]);

  useEffect(() => {
    setIssues([]);
    loadIssues();
    return () => { requestRef.current++; };
  }, [loadIssues]);

  const handleAccept = useCallback((issueId: string) => {
    setActionLoading(issueId);
    api.acceptAuditIssue(dbId, issueId)
      .then(() => {
        toast.success('Issue accepted');
        loadIssues();
      })
      .catch(err => toast.error(`Failed: ${err.message}`))
      .finally(() => setActionLoading(null));
  }, [dbId, loadIssues]);

  const handleReject = useCallback((issueId: string) => {
    setActionLoading(issueId);
    api.rejectAuditIssue(dbId, issueId)
      .then(() => {
        toast.success('Issue rejected');
        loadIssues();
      })
      .catch(err => toast.error(`Failed: ${err.message}`))
      .finally(() => setActionLoading(null));
  }, [dbId, loadIssues]);

  if (issues.length === 0) return null;

  const openIssues = issues.filter(i => i.status === 'open');
  const resolvedIssues = issues.filter(i => i.status !== 'open');

  return (
    <div className="bg-app-card rounded-lg border border-app-border p-3">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold text-app-text-secondary mb-3">
        <Scan size={14} className="text-app-accent" />
        Audit Issues
        {openIssues.length > 0 && (
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500/20 text-app-error dark:text-red-400">
            {openIssues.length} open
          </span>
        )}
      </h2>

      <div className="space-y-2">
        {/* Open issues first */}
        {openIssues.map(issue => {
          const Icon = SEVERITY_ICONS[issue.severity];
          const isActioning = actionLoading === issue.issueId;
          const issueTypeLabel = ISSUE_TYPE_LABELS[issue.issueType] || issue.issueType;
          const issueDisambiguator = issue.issueId.slice(-6);

          return (
            <div
              key={issue.issueId}
              className={`rounded-lg border p-3 ${SEVERITY_BG[issue.severity]}`}
            >
              <div className="flex items-start gap-2">
                <Icon size={14} className={`flex-shrink-0 mt-0.5 ${SEVERITY_COLORS[issue.severity]}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[10px] font-medium text-app-text-muted uppercase tracking-wide">
                      {ISSUE_TYPE_LABELS[issue.issueType] || issue.issueType}
                    </span>
                  </div>
                  <p className="text-xs text-app-text leading-relaxed break-words">{issue.description}</p>
                  {issue.suggestedValue ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-app-text-muted">Current:</span>
                      <span className="text-app-error dark:text-red-400 line-through break-words min-w-0">{issue.currentValue}</span>
                      <span className="text-app-text-muted">→</span>
                      <span className="text-app-success dark:text-green-400 font-medium break-words min-w-0">{issue.suggestedValue}</span>
                      {issue.suggestedSource && (
                        <span className="text-app-text-subtle break-words min-w-0">({issue.suggestedSource})</span>
                      )}
                    </div>
                  ) : null}
                  <div className="mt-2 flex items-center gap-2">
                    {issue.issueType === 'missing_gender' && issue.suggestedValue ? (
                      <button
                        onClick={() => handleAccept(issue.issueId)}
                        disabled={isActioning}
                        aria-label={`Apply fix for ${issueTypeLabel} issue ${issueDisambiguator}`}
                        className="px-2.5 py-1 rounded text-[11px] font-medium bg-green-600/20 text-app-success dark:text-green-400 hover:bg-green-600/30 transition-colors flex items-center gap-1 disabled:opacity-50"
                      >
                        {isActioning ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />}
                        Apply Fix
                      </button>
                    ) : (
                      <button
                        onClick={() => handleAccept(issue.issueId)}
                        disabled={isActioning}
                        aria-label={`Dismiss ${issueTypeLabel} issue ${issueDisambiguator}`}
                        className="px-2.5 py-1 rounded text-[11px] font-medium bg-app-hover text-app-text-muted hover:bg-app-border transition-colors disabled:opacity-50"
                      >
                        {isActioning ? <Loader2 size={10} className="animate-spin" /> : null}
                        Dismiss
                      </button>
                    )}
                    <button
                      onClick={() => handleReject(issue.issueId)}
                      disabled={isActioning}
                      aria-label={`Mark ${issueTypeLabel} as not an issue ${issueDisambiguator}`}
                      className="px-2.5 py-1 rounded text-[11px] font-medium bg-red-600/20 text-app-error dark:text-red-400 hover:bg-red-600/30 transition-colors disabled:opacity-50"
                    >
                      Not an issue
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Resolved issues collapsed */}
        {resolvedIssues.length > 0 && (
          <div className="text-[10px] text-app-text-subtle pt-1">
            {resolvedIssues.length} resolved issue(s):
            {resolvedIssues.map(issue => (
              <span key={issue.issueId} className={`ml-1.5 px-1.5 py-0.5 rounded ${STATUS_BADGE[issue.status] ?? ''}`}>
                {ISSUE_TYPE_LABELS[issue.issueType] || issue.issueType} — {issue.status}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
