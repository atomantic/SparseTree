import type { AuditIssueType, AuditRunConfig } from '@fsf/shared';

export const DEFAULT_CONFIG: AuditRunConfig = {
  depthLimit: null,
  checksEnabled: ['impossible_date', 'parent_age_conflict', 'placeholder_name', 'missing_gender', 'orphaned_edge', 'date_mismatch', 'place_mismatch',
    'name_mismatch', 'missing_parents', 'duplicate_suspect'],
  batchSize: 50,
};

export type StoredAuditConfig = Partial<Omit<AuditRunConfig, 'checksEnabled'>> & { checksEnabled?: string[] };
const supportedChecks: ReadonlySet<string> = new Set(DEFAULT_CONFIG.checksEnabled);
export const configureAudit = (input?: StoredAuditConfig | null): AuditRunConfig => {
  const { depthLimit = DEFAULT_CONFIG.depthLimit, checksEnabled = DEFAULT_CONFIG.checksEnabled,
    batchSize = DEFAULT_CONFIG.batchSize } = input ?? {};
  return {
    depthLimit,
    checksEnabled: checksEnabled.filter((type): type is AuditIssueType => supportedChecks.has(type)),
    batchSize: Number.isFinite(batchSize) ? Math.max(1, Math.floor(batchSize)) : DEFAULT_CONFIG.batchSize,
  };
};
