import { useEffect, useId, useRef, useState } from 'react';
import { X, Loader2 } from '../../lib/icons';
import { api } from '../../services/api';
import { AccessibleDialog } from '../ui/AccessibleDialog';

interface WhyInterestingModalProps {
  onClose: () => void;
  onSave: (whyInteresting: string, tags: string[]) => void;
  onRemove?: () => void;
  initialWhyInteresting?: string;
  initialTags?: string[];
  pendingAction: 'save' | 'remove' | null;
  error: string | null;
  personName?: string;
}

export function WhyInterestingModal({
  onClose,
  onSave,
  onRemove,
  initialWhyInteresting = '',
  initialTags = [],
  pendingAction,
  error,
  personName,
}: WhyInterestingModalProps) {
  const [whyInteresting, setWhyInteresting] = useState(initialWhyInteresting);
  const [tags, setTags] = useState<string[]>(initialTags);
  const [tagInput, setTagInput] = useState('');
  const [presetTags, setPresetTags] = useState<string[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);

  const id = useId();
  const whyInterestingRef = useRef<HTMLTextAreaElement>(null);
  const isBusy = pendingAction !== null;

  useEffect(() => {
    let active = true;
    api.getFavoriteTags().then(data => {
      if (active) {
        setPresetTags(data.presetTags);
        setAllTags(data.allTags);
      }
    }).catch(() => {
      if (active) {
        setPresetTags(['royalty', 'immigrant', 'revolutionary', 'founder', 'notable', 'military', 'religious']);
      }
    });
    return () => { active = false; };
  }, []);

  const handleTagAdd = (tag: string) => {
    const normalizedTag = tag.toLowerCase().trim();
    if (normalizedTag && !tags.includes(normalizedTag)) {
      setTags([...tags, normalizedTag]);
    }
    setTagInput('');
  };

  const handleTagRemove = (tagToRemove: string) => {
    setTags(tags.filter(t => t !== tagToRemove));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isBusy && e.key === 'Enter' && tagInput.trim()) {
      e.preventDefault();
      handleTagAdd(tagInput);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBusy && whyInteresting.trim()) {
      onSave(whyInteresting.trim(), tags);
    }
  };

  // Filter suggestions based on input
  const suggestions = tagInput.trim()
    ? allTags.filter(t =>
        t.toLowerCase().includes(tagInput.toLowerCase()) && !tags.includes(t)
      ).slice(0, 5)
    : [];

  // Show preset tags that haven't been added yet
  const availablePresets = presetTags.filter(t => !tags.includes(t));

  return (
    <AccessibleDialog
      open
      labelledBy={`${id}-title`}
      initialFocusRef={whyInterestingRef}
      canClose={!isBusy}
      onClose={onClose}
    >
      <div className="w-full max-w-md max-h-full overflow-y-auto bg-app-card border border-app-border rounded-lg shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-app-border">
          <h2 id={`${id}-title`} className="text-lg font-semibold text-app-text">
            {onRemove ? 'Edit Favorite' : 'Add to Favorites'}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={isBusy}
            className="p-1 text-app-text-muted hover:text-app-text transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit}>
          <div className="px-6 py-4 space-y-4">
            {personName && (
              <p className="text-sm text-app-text-muted">
                Marking <span className="text-app-text font-medium">{personName}</span> as a favorite
              </p>
            )}

            {/* Why Interesting */}
            <div>
              <label htmlFor={`${id}-reason`} className="block text-sm font-medium text-app-text-secondary mb-2">
                Why is this person interesting?
              </label>
              <textarea
                id={`${id}-reason`}
                ref={whyInterestingRef}
                readOnly={isBusy}
                value={whyInteresting}
                onChange={e => setWhyInteresting(e.target.value)}
                placeholder="e.g., Direct ancestor who immigrated from Ireland..."
                rows={4}
                className="w-full px-3 py-2 bg-app-bg border border-app-border rounded text-app-text placeholder-app-placeholder focus:border-app-accent focus:outline-none resize-none"
              />
            </div>

            {/* Tags */}
            <div>
              <label htmlFor={`${id}-tags`} className="block text-sm font-medium text-app-text-secondary mb-2">
                Tags (optional)
              </label>

              {/* Current tags */}
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-2">
                  {tags.map(tag => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-app-accent/20 text-app-accent rounded text-sm"
                    >
                      {tag}
                      <button
                        type="button"
                        aria-label={`Remove tag ${tag}`}
                        onClick={() => handleTagRemove(tag)}
                        disabled={isBusy}
                        className="hover:text-app-text"
                      >
                        <X size={14} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Tag input */}
              <div className="relative">
                <input
                  id={`${id}-tags`}
                  type="text"
                  readOnly={isBusy}
                  value={tagInput}
                  onChange={e => setTagInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Type a tag and press Enter"
                  className="w-full px-3 py-2 bg-app-bg border border-app-border rounded text-app-text placeholder-app-placeholder focus:border-app-accent focus:outline-none"
                />

                {/* Suggestions dropdown */}
                {suggestions.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-app-card border border-app-border rounded shadow-lg z-10">
                    {suggestions.map(suggestion => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => handleTagAdd(suggestion)}
                        disabled={isBusy}
                        className="w-full px-3 py-2 text-left text-sm text-app-text-secondary hover:bg-app-border hover:text-app-text"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Preset tag suggestions */}
              {availablePresets.length > 0 && (
                <div className="mt-2">
                  <p className="text-xs text-app-text-subtle mb-1">Suggested:</p>
                  <div className="flex flex-wrap gap-1">
                    {availablePresets.slice(0, 6).map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleTagAdd(preset)}
                        disabled={isBusy}
                        className="px-2 py-0.5 bg-app-border text-app-text-muted rounded text-xs hover:bg-app-hover hover:text-app-text transition-colors"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {error && (
            <p role="alert" className="px-6 pb-4 text-sm text-app-error">{error}</p>
          )}

          {/* Footer */}
          <div className="flex flex-wrap justify-end gap-3 px-6 py-4 border-t border-app-border">
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                disabled={isBusy}
                className="mr-auto px-3 py-2 bg-app-error-subtle text-app-error border border-app-error/30 rounded hover:bg-app-error/20 transition-colors disabled:opacity-50 text-sm"
              >
                {pendingAction === 'remove' ? 'Removing...' : 'Remove from Favorites'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="px-4 py-2 text-app-text-secondary hover:text-app-text transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy || !whyInteresting.trim()}
              className="px-4 py-2 bg-app-accent text-white rounded hover:bg-app-accent-hover transition-colors disabled:opacity-50 flex items-center gap-2"
            >
              {pendingAction === 'save' ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Saving...
                </>
              ) : (
                'Save'
              )}
            </button>
          </div>
        </form>
      </div>
    </AccessibleDialog>
  );
}
