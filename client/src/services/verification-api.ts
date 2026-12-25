import type { VerificationDecisionInput, VerificationGeneration, VerificationItem } from '@fsf/shared';
import { fetchJson } from './api';

const treePath = (dbId: string) => `/verify/${encodeURIComponent(dbId)}`;

export const verificationApi = {
  next(dbId: string, after: string | undefined, signal: AbortSignal) {
    const query = after ? `?after=${encodeURIComponent(after)}` : '';
    return fetchJson<VerificationItem | null>(`${treePath(dbId)}/next${query}`, { signal });
  },
  progress(dbId: string, signal: AbortSignal) {
    return fetchJson<VerificationGeneration[]>(`${treePath(dbId)}/progress`, { signal });
  },
  decide(dbId: string, input: VerificationDecisionInput) {
    return fetchJson<null>(`${treePath(dbId)}/decisions`, { method: 'PUT', body: JSON.stringify(input) });
  },
};
