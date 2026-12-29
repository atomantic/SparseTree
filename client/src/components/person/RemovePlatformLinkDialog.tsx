import { useId, useRef, useState } from 'react';
import type { EditablePlatform, PersonAugmentation } from '@fsf/shared';
import toast from '../../lib/toast';
import { getProviderDisplay } from '../../constants/providers';
import { api } from '../../services/api';
import { AccessibleDialog } from '../ui/AccessibleDialog';

interface RemovePlatformLinkDialogProps {
  personId: string;
  platform: EditablePlatform;
  onClose: () => void;
  onRemoved: (data: PersonAugmentation) => void;
}

export function RemovePlatformLinkDialog({ personId, platform, onClose, onRemoved }: RemovePlatformLinkDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const providerName = getProviderDisplay(platform).name;

  const remove = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const data = await api.removePlatformLink(personId, platform);
      onRemoved(data);
      toast.success(`Removed ${providerName} link`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Failed to remove link');
    } finally {
      setPending(false);
    }
  };

  return (
    <AccessibleDialog open labelledBy={titleId} initialFocusRef={cancelRef} canClose={!pending} onClose={onClose}>
      <div className="w-full max-w-sm rounded-lg border border-app-border bg-app-card p-4 shadow-xl">
        <h3 id={titleId} className="font-semibold text-app-text">Remove {providerName} link?</h3>
        <p className="mt-2 text-sm text-app-text-secondary">Downloaded photos will stay on this person.</p>
        {error && <p role="alert" className="mt-2 text-sm text-app-error-text">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            ref={cancelRef}
            disabled={pending}
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-app-text-secondary hover:bg-app-hover disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={remove}
            className="rounded bg-app-error-subtle px-3 py-1.5 text-sm text-app-error-text hover:bg-app-error/20 disabled:opacity-50"
          >
            {pending ? 'Removing…' : 'Remove link'}
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
}
