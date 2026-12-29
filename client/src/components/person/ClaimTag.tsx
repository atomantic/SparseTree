export interface ListItem {
  id: string;
  value: string;
  source: string;
  isOverridden?: boolean;
  originalValue?: string;
}

interface ClaimTagProps {
  item: ListItem;
  kind: 'alias' | 'occupation';
  onRemove: (id: string) => void;
}

export function ClaimTag({ item, kind, onRemove }: ClaimTagProps) {
  const isLocal = item.source === 'local';
  const localClass = kind === 'alias'
    ? 'bg-app-accent/20 text-app-accent'
    : 'bg-app-warning/20 text-app-warning';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs ${
        isLocal ? localClass : 'bg-app-bg text-app-text-secondary'
      }`}
    >
      {item.value}
      {isLocal && (
        <button
          onClick={() => onRemove(item.id)}
          className="hover:text-app-error"
          aria-label="Remove"
          title="Remove"
        >
          ×
        </button>
      )}
    </span>
  );
}
