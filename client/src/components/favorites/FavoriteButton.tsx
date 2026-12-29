import { useState, useEffect } from 'react';
import { Star, Loader2 } from '../../lib/icons';
import toast from '../../lib/toast';
import { api } from '../../services/api';
import type { FavoriteData } from '../../services/api';
import { WhyInterestingModal } from './WhyInterestingModal';

interface FavoriteButtonProps {
  dbId: string;
  personId: string;
  personName?: string;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  onFavoriteChange?: (isFavorite: boolean) => void;
}

export function FavoriteButton({
  dbId,
  personId,
  personName,
  size = 'md',
  showLabel = false,
  onFavoriteChange,
}: FavoriteButtonProps) {
  const [favorite, setFavorite] = useState<FavoriteData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);

  const iconSizes = { sm: 16, md: 20, lg: 24 };
  const iconSize = iconSizes[size];

  useEffect(() => {
    setLoading(true);
    // Use db-scoped API
    api.getDbFavorite(dbId, personId)
      .then(data => setFavorite(data))
      .catch(() => setFavorite(null))
      .finally(() => setLoading(false));
  }, [dbId, personId]);

  const handleRemoveFavorite = () => {
    setPendingAction('remove');
    setError(null);

    api.removeDbFavorite(dbId, personId)
      .then(() => {
        setFavorite(null);
        setShowModal(false);
        toast.success('Removed from favorites');
        onFavoriteChange?.(false);
      })
      .catch(err => setError(`Failed to remove favorite: ${err.message}`))
      .finally(() => setPendingAction(null));
  };

  const handleSave = (whyInteresting: string, tags: string[]) => {
    setPendingAction('save');
    setError(null);

    const isUpdate = favorite?.isFavorite;
    const apiCall = isUpdate
      ? api.updateDbFavorite(dbId, personId, whyInteresting, tags)
      : api.addDbFavorite(dbId, personId, whyInteresting, tags);

    apiCall
      .then(({ favorite: savedFavorite }) => {
        setFavorite(savedFavorite);
        setShowModal(false);
        toast.success(isUpdate ? 'Favorite updated' : 'Added to favorites');
        onFavoriteChange?.(true);
      })
      .catch(err => setError(`Failed to save favorite: ${err.message}`))
      .finally(() => setPendingAction(null));
  };

  const isFavorite = favorite?.isFavorite;

  const buttonClasses = `
    flex items-center gap-1.5 transition-colors
    ${isFavorite
      ? 'text-yellow-400 hover:text-yellow-300'
      : 'text-app-text-muted hover:text-yellow-400'
    }
    ${loading ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
  `;

  return (
    <>
      <button
        onClick={event => {
          event.currentTarget.focus();
          setError(null);
          setShowModal(true);
        }}
        disabled={loading}
        aria-haspopup="dialog"
        className={buttonClasses}
        title={isFavorite ? `Favorite: ${favorite.whyInteresting}` : 'Add to favorites'}
      >
        {loading ? (
          <Loader2 size={iconSize} className="animate-spin" />
        ) : (
          <Star
            size={iconSize}
            className={isFavorite ? 'fill-current' : ''}
          />
        )}
        {showLabel && (
          <span className={`text-sm ${isFavorite ? 'text-yellow-800 dark:text-yellow-400' : 'text-app-text-muted'}`}>
            {isFavorite ? 'Favorite' : 'Add to Favorites'}
          </span>
        )}
      </button>

      {showModal && (
        <WhyInterestingModal
          onClose={() => setShowModal(false)}
          onSave={handleSave}
          onRemove={isFavorite ? handleRemoveFavorite : undefined}
          initialWhyInteresting={favorite?.whyInteresting}
          initialTags={favorite?.tags}
          pendingAction={pendingAction}
          error={error}
          personName={personName}
        />
      )}
    </>
  );
}
