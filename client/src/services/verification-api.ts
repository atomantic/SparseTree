import type { VerificationDecisionInput, VerificationOverview } from '@fsf/shared';
import { fetchJson } from './api';

const treePath = (dbId: string) => `/verify/${encodeURIComponent(dbId)}`;

export const verificationApi = {
  overview(dbId: string, after: string | undefined, signal: AbortSignal) {
    const query = new URLSearchParams({ progress: 'true' });
    if (after) query.set('after', after);
    return fetchJson<VerificationOverview>(`${treePath(dbId)}/next?${query}`, { signal });
  },
  decide(dbId: string, input: VerificationDecisionInput) {
    return fetchJson<null>(`${treePath(dbId)}/decisions`, { method: 'PUT', body: JSON.stringify(input) });
  },
};
