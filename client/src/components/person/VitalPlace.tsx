import { useState } from 'react';
import { Loader2, RotateCcw } from '../../lib/icons';
import toast from 'react-hot-toast';

export function VitalPlace({ label, value, onRevert }: {
  label: string;
  value?: string;
  onRevert?: () => Promise<void>;
}) {
  const [reverting, setReverting] = useState(false);

  if (!value && !onRevert) return null;

  const revert = async () => {
    if (!onRevert) return;
    setReverting(true);
    await onRevert().catch((err: Error) => toast.error(err.message || 'Failed to revert'));
    setReverting(false);
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      {value && (
        <span className="max-w-[150px] truncate text-xs text-app-text-subtle" title={value}>
          • {value}
        </span>
      )}
      {onRevert && (
        <button
          type="button"
          aria-label={`Revert ${label} to original`}
          title={`Revert ${label} to original`}
          onClick={revert}
          disabled={reverting}
          className="shrink-0 rounded p-1 text-app-text-muted hover:bg-app-hover hover:text-app-accent disabled:opacity-50"
        >
          {reverting ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
        </button>
      )}
    </div>
  );
}
