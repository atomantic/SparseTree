import type { ReactNode } from 'react';

export function FamilyColumn({ icon, title, addName, onAdd, emptyText, isEmpty, children }: {
  icon: ReactNode;
  title: string;
  addName: string;
  onAdd?: () => void;
  emptyText: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2 md:bg-app-bg/30 md:border md:border-app-border/50 md:rounded-lg md:p-2">
      <div className="flex w-full items-center justify-between gap-2 text-xs text-app-text-muted md:pb-1 md:border-b md:border-app-border/40">
        <div className="flex items-center gap-1">
          {icon}
          <h2 className="font-normal">{title}</h2>
        </div>
        {onAdd && (
          <button
            type="button"
            className="min-h-[32px] pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px] whitespace-nowrap rounded px-2 py-1 text-xs text-app-accent hover:bg-app-accent/10"
            title={`Add or link a ${addName}`}
            aria-label={`Add ${addName}`}
            onClick={onAdd}
          >
            + Add
          </button>
        )}
      </div>
      {isEmpty ? (
        <span className="text-xs text-app-text-subtle">{emptyText}</span>
      ) : (
        <div className="flex flex-wrap gap-1.5">{children}</div>
      )}
    </div>
  );
}
