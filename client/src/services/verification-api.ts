import type {
  VerificationDecision, VerificationDecisionInput, VerificationItem, VerificationOverview, VerificationSavedDecision, VerificationSubject,
} from '@fsf/shared';
import { fetchJson } from './api';

const treePath = (dbId: string) => `/verify/${encodeURIComponent(dbId)}`;

export const verificationApi = {
  next(dbId: string, after: string | undefined, signal: AbortSignal) {
    const query = after ? `?after=${encodeURIComponent(after)}` : '';
    return fetchJson<VerificationItem | null>(`${treePath(dbId)}/next${query}`, { signal });
  },
  overview(dbId: string, after: string | undefined, signal: AbortSignal) {
    const query = new URLSearchParams({ progress: 'true' });
    if (after) query.set('after', after);
    return fetchJson<VerificationOverview>(`${treePath(dbId)}/next?${query}`, { signal });
  },
  decide(dbId: string, input: VerificationDecisionInput) {
    return fetchJson<null>(`${treePath(dbId)}/decisions`, { method: 'PUT', body: JSON.stringify(input) });
  },
  listDecisions(dbId: string, decision: VerificationDecision, signal: AbortSignal) {
    return fetchJson<VerificationSavedDecision[]>(`${treePath(dbId)}/decisions?${new URLSearchParams({ decision })}`, { signal });
  },
  clear(dbId: string, subject: VerificationSubject) {
    return fetchJson<null>(`${treePath(dbId)}/decisions`, { method: 'DELETE', body: JSON.stringify(subject) });
  },
};
