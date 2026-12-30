import { useState, useRef, useEffect } from 'react';
import { flushSync } from 'react-dom';
import toast from '../../lib/toast';

export const inlineButtonClass =
  'inline-flex items-center justify-center min-h-8 min-w-8 pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded transition-colors disabled:opacity-50';

interface InlineEditOptions {
  value: string | null | undefined;
  onSave: (value: string) => Promise<void>;
  onRevert?: () => Promise<void>;
  validate?: (draft: string) => string | null;
}

export function useInlineEdit<T extends HTMLInputElement | HTMLTextAreaElement>({
  value,
  onSave,
  onRevert,
  validate,
}: InlineEditOptions) {
  const [isEditing, setIsEditing] = useState(false);
  // null until the user types, so an untouched editor follows parent refreshes
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isReverting, setIsReverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<T>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const startEditing = () => {
    setDraft(null);
    setError(null);
    setIsEditing(true);
  };

  const cancel = () => {
    if (savingRef.current) return;
    setIsEditing(false);
  };

  const changeDraft = (next: string) => {
    setDraft(next);
    setError(null);
  };

  const save = async () => {
    if (savingRef.current) return;
    if (draft === null || draft === (value ?? '')) {
      setIsEditing(false);
      return;
    }

    const invalid = validate?.(draft) ?? null;
    setError(invalid);
    if (invalid) return;

    savingRef.current = true;
    setIsSaving(true);
    const saved = await onSave(draft).then(
      () => true,
      err => {
        toast.error(err.message || 'Failed to save');
        return false;
      },
    );
    savingRef.current = false;
    // Re-enable the input before focusing it
    flushSync(() => setIsSaving(false));
    if (saved) setIsEditing(false);
    else inputRef.current?.focus();
  };

  const revert = async () => {
    if (!onRevert) return;
    setIsReverting(true);
    await onRevert().catch(err => {
      toast.error(err.message || 'Failed to revert');
    });
    setIsReverting(false);
  };

  return {
    isEditing,
    editValue: draft ?? value ?? '',
    isSaving,
    isReverting,
    error,
    inputRef,
    startEditing,
    changeDraft,
    save,
    cancel,
    revert,
  };
}
