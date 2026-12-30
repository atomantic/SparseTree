import { Pencil, Check, X, RotateCcw, Loader2 } from '../../lib/icons';
import { inlineButtonClass, useInlineEdit } from './useInlineEdit';

interface EditableFieldProps {
  value: string | null | undefined;
  originalValue?: string | null;
  isOverridden?: boolean;
  onSave: (value: string) => Promise<void>;
  onRevert?: () => Promise<void>;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  displayClassName?: string;
  inputClassName?: string;
  emptyText?: string;
  disabled?: boolean;
  heading?: boolean;
}

export function EditableField({
  value,
  originalValue,
  isOverridden = false,
  onSave,
  onRevert,
  label,
  placeholder = 'Enter value...',
  multiline = false,
  className = '',
  displayClassName = '',
  inputClassName = '',
  emptyText = 'Not specified',
  disabled = false,
  heading = false,
}: EditableFieldProps) {
  const accessibleLabel = label.toLowerCase();
  const {
    isEditing, editValue, isSaving, isReverting, inputRef,
    startEditing, changeDraft, save, cancel, revert,
  } = useInlineEdit<HTMLInputElement | HTMLTextAreaElement>({ value, onSave, onRevert });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !multiline) {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape') {
      cancel();
    }
  };

  if (isEditing) {
    return (
      <div className={`flex items-start gap-2 ${className}`}>
        {heading && <h1 className="sr-only">{value || emptyText}</h1>}
        {multiline ? (
          <textarea
            ref={inputRef as React.RefObject<HTMLTextAreaElement>}
            value={editValue}
            onChange={(e) => changeDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label={label}
            className={`flex-1 px-2 py-1 bg-app-bg border border-app-accent rounded text-app-text text-sm focus:outline-none focus:ring-1 focus:ring-app-accent resize-none min-h-[60px] ${inputClassName}`}
            disabled={isSaving}
          />
        ) : (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            type="text"
            value={editValue}
            onChange={(e) => changeDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label={label}
            className={`flex-1 px-2 py-1 bg-app-bg border border-app-accent rounded text-app-text text-sm focus:outline-none focus:ring-1 focus:ring-app-accent min-h-8 pointer-coarse:min-h-11 ${inputClassName}`}
            disabled={isSaving}
          />
        )}
        <button
          type="button"
          onClick={save}
          disabled={isSaving}
          className={`${inlineButtonClass} text-app-success hover:bg-app-success/10`}
          title="Save"
          aria-label={`Save ${accessibleLabel}`}
        >
          {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={isSaving}
          className={`${inlineButtonClass} text-app-error hover:bg-app-error/10`}
          title="Cancel"
          aria-label={`Cancel editing ${accessibleLabel}`}
        >
          <X size={16} />
        </button>
      </div>
    );
  }

  return (
    <div className={`group flex items-start gap-2 ${className}`}>
      <div className={`flex-1 flex min-h-8 pointer-coarse:min-h-11 flex-col justify-center ${displayClassName}`}>
        <div className="flex items-center gap-2">
          {heading ? (
            <h1 className={`m-0 ${value ? 'text-app-text' : 'text-app-text-subtle italic'}`}>
              {value || emptyText}
            </h1>
          ) : (
            <span className={value ? 'text-app-text' : 'text-app-text-subtle italic'}>
              {value || emptyText}
            </span>
          )}
          {isOverridden && (
            <span className="shrink-0 whitespace-nowrap px-1.5 py-0.5 text-xs bg-amber-500/20 text-app-warning rounded" title="This value has been edited">
              edited
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 transition-opacity">
        {!disabled && (
          <button
            type="button"
            onClick={startEditing}
            className={`${inlineButtonClass} text-app-text-muted hover:text-app-accent hover:bg-app-accent/10`}
            title={`Edit ${accessibleLabel}`}
            aria-label={`Edit ${accessibleLabel}`}
          >
            <Pencil size={14} />
          </button>
        )}
        {isOverridden && onRevert && (
          <button
            type="button"
            onClick={revert}
            disabled={isReverting}
            className={`${inlineButtonClass} text-app-text-muted hover:text-amber-500 hover:bg-amber-500/10`}
            title={`Revert ${accessibleLabel} to original: ${originalValue ?? 'empty'}`}
            aria-label={`Revert ${accessibleLabel} to original`}
          >
            {isReverting ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
          </button>
        )}
      </div>
    </div>
  );
}
