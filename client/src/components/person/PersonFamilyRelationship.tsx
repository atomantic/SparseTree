import { useId, useRef, useState } from 'react';
import { Link } from '../../lib/router';
import { User } from '../../lib/icons';
import toast from 'react-hot-toast';
import type { PersonFamily } from '@fsf/shared';
import { api } from '../../services/api';
import type { RelationshipType } from '../../types/relationship';
import { AccessibleDialog } from '../ui/AccessibleDialog';

export interface RelationshipRemoval {
  targetId: string;
  targetName: string;
  type: RelationshipType;
  label: 'parent' | 'spouse' | 'child';
}

interface FamilyMemberCardProps {
  person: PersonFamily['relatives'][string];
  dbId: string;
  type: RelationshipType;
  onRemove: (relationship: RelationshipRemoval) => void;
  gender?: 'male' | 'female';
}

export function FamilyMemberCard({ person, dbId, type, onRemove, gender }: FamilyMemberCardProps) {
  const { id, lifespan, hasPhoto } = person;
  const displayName = person.name || id.slice(0, 8);
  const firstName = displayName.split(' ')[0];
  const label = type === 'father' || type === 'mother' ? 'parent' : type;
  // Use person's gender if available, otherwise use the passed gender prop
  const effectiveGender = person.gender || gender;

  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-app-bg/50">
      <Link
        to={`/person/${dbId}/${id}`}
        className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-app-hover transition-colors group min-w-0"
      >
        {/* Photo or placeholder */}
        {hasPhoto ? (
          <img
            src={api.getPhotoUrl(id)}
            alt={displayName}
            className="w-8 h-8 rounded-full object-cover flex-shrink-0"
          />
        ) : (
          <div className="w-8 h-8 rounded-full bg-app-card flex items-center justify-center flex-shrink-0">
            <User size={14} className="text-app-text-subtle" />
          </div>
        )}
        {/* Name and lifespan */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="text-xs font-medium text-app-text truncate group-hover:text-app-accent">
              {firstName}
            </span>
            {effectiveGender && effectiveGender !== 'unknown' && (
              <span className={`text-[10px] ${effectiveGender === 'male' ? 'text-app-male' : 'text-app-female'}`}>
                {effectiveGender === 'male' ? '♂' : '♀'}
              </span>
            )}
          </div>
          {lifespan && (
            <span className="text-[10px] text-app-text-subtle truncate block">
              {lifespan}
            </span>
          )}
        </div>
      </Link>
      <button
        type="button"
        aria-label={`Remove ${displayName} as ${label}`}
        onClick={() => onRemove({ targetId: id, targetName: displayName, type, label })}
        className="shrink-0 rounded px-2 py-1 text-xs text-app-error hover:bg-app-error/10"
      >
        Remove
      </button>
    </div>
  );
}

interface RemoveRelationshipDialogProps {
  dbId: string;
  personId: string;
  relationshipRemoval: RelationshipRemoval;
  reload: () => Promise<void>;
  onClose: () => void;
  onRemoved: () => void;
}

export function RemoveRelationshipDialog({
  dbId, personId, relationshipRemoval, reload, onClose, onRemoved,
}: RemoveRelationshipDialogProps) {
  const [removingRelationship, setRemovingRelationship] = useState(false);
  const removalHeadingId = useId();
  const cancelRemovalRef = useRef<HTMLButtonElement>(null);

  const removeRelationship = async () => {
    if (removingRelationship) return;
    setRemovingRelationship(true);
    const { type, targetId } = relationshipRemoval;
    try {
      await api.unlinkRelationship(dbId, personId, type, targetId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to remove the relationship');
      setRemovingRelationship(false);
      return;
    }
    await reload().then(() => {
      toast.success('Relationship removed');
      onRemoved();
    }).catch(() => toast.error('Relationship removed, but the family could not be refreshed'));
    onClose();
  };

  return (
    <AccessibleDialog
      open
      labelledBy={removalHeadingId}
      initialFocusRef={cancelRemovalRef}
      canClose={!removingRelationship}
      onClose={onClose}
    >
      <div className="w-full max-w-md rounded-lg border border-app-border bg-app-card p-5 shadow-xl">
        <h2 id={removalHeadingId} className="font-semibold text-app-text">
          Remove {relationshipRemoval.targetName} as {relationshipRemoval.label}?
        </h2>
        <p className="mt-2 text-sm text-app-text-muted">Both people will stay in the tree.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            ref={cancelRemovalRef}
            onClick={onClose}
            disabled={removingRelationship}
            className="rounded-lg border border-app-border px-4 py-2 text-sm hover:bg-app-hover disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void removeRelationship()}
            aria-disabled={removingRelationship}
            className="rounded-lg border border-app-error px-4 py-2 text-sm text-app-error hover:bg-app-error/10 aria-disabled:opacity-50"
          >
            {removingRelationship ? 'Removing…' : 'Remove relationship'}
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
}
