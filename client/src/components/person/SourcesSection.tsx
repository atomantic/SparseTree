import type { SourceCitation } from '@fsf/shared';
import { FileText } from '../../lib/icons';

const GROUPS: Array<{ fact: SourceCitation['fact']; label: string }> = [
  { fact: 'birth', label: 'Birth' },
  { fact: 'death', label: 'Death' },
  { fact: 'burial', label: 'Burial' },
  { fact: undefined, label: 'Person' },
];

/** Read-only list of recorded sources, grouped by the fact they support. */
export function SourcesSection({ sources }: { sources?: SourceCitation[] }) {
  if (!sources?.length) return null;

  const groups = GROUPS
    .map(group => ({ ...group, citations: sources.filter(source => source.fact === group.fact) }))
    .filter(group => group.citations.length > 0);

  return (
    <section aria-label="Sources" className="bg-app-card rounded-lg border border-app-border p-3">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold text-app-text-secondary mb-2">
        <FileText size={14} className="text-app-accent" />
        Sources
      </h2>
      <div className="space-y-3">
        {groups.map(({ label, citations }) => (
          <div key={label}>
            <h3 className="mb-1 text-xs text-app-text-muted">{label}</h3>
            <ul className="space-y-1.5" aria-label={`${label} sources`}>
              {citations.map((source, index) => {
                const details = [source.author, source.publisher, source.repository].filter(Boolean).join(' • ');
                return (
                  <li key={index} className="text-xs [overflow-wrap:anywhere]">
                    <div className="text-app-text">{source.title ?? 'Untitled source'}</div>
                    {source.page && <div className="text-app-text-muted">Page: {source.page}</div>}
                    {details && <div className="text-app-text-subtle">{details}</div>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
