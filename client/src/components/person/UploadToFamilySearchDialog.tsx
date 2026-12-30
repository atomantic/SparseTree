import { useState, useEffect, useId, useRef } from 'react';
import { X, Upload, Loader2, Check, AlertCircle, ArrowRight, RefreshCw, Camera, User } from '../../lib/icons';
import toast from '../../lib/toast';
import { api, BASE_URL, type UploadComparisonResult } from '../../services/api';
import { AccessibleDialog } from '../ui/AccessibleDialog';

interface UploadToFamilySearchDialogProps {
  dbId: string;
  personId: string;
  onClose: () => void;
  onPhotoSynced?: () => void; // Called when photo is uploaded and synced to local cache
}

export function UploadToFamilySearchDialog({ dbId, personId, onClose, onPhotoSynced }: UploadToFamilySearchDialogProps) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<UploadComparisonResult | null>(null);
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set());
  const [uploadPhoto, setUploadPhoto] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const photo = comparison?.photo;
  const canUploadPhoto = Boolean(photo?.localPhotoUrl && photo.localPhotoPath);
  const includePhoto = uploadPhoto && canUploadPhoto;

  useEffect(() => {
    loadComparison();
  }, [dbId, personId]);

  const loadComparison = async () => {
    setLoading(true);
    setError(null);
    setNeedsRefresh(false);

    const result = await api.compareForUpload(dbId, personId).catch(err => {
      // Check if error indicates we need to refresh first
      if (err.message?.includes('Refresh from FamilySearch')) {
        setNeedsRefresh(true);
        setError(null);
      } else {
        setError(err.message);
      }
      return null;
    });

    if (result) {
      setComparison(result);
      // Pre-select all uploadable differences
      const uploadable = result.differences
        .filter(d => d.canUpload)
        .map(d => d.field);
      setSelectedFields(new Set(uploadable));
    }

    setLoading(false);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);

    const result = await api.refreshFromFamilySearch(dbId, personId).catch(err => {
      toast.error(err.message);
      return null;
    });

    if (result) {
      if (result.wasRedirected) {
        toast.success(`Person was merged on FamilySearch. Updated to new ID: ${result.newFsId}`);
      } else {
        toast.success('Refreshed data from FamilySearch');
      }
      // Reload comparison with fresh data
      await loadComparison();
    }

    setRefreshing(false);
  };

  const toggleField = (field: string) => {
    setSelectedFields(prev => {
      const next = new Set(prev);
      if (next.has(field)) {
        next.delete(field);
      } else {
        next.add(field);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (!comparison) return;
    const uploadable = comparison.differences.filter(d => d.canUpload).map(d => d.field);
    if (selectedFields.size === uploadable.length) {
      setSelectedFields(new Set());
    } else {
      setSelectedFields(new Set(uploadable));
    }
  };

  const handleUpload = async () => {
    const fieldsToUpload = Array.from(selectedFields);
    if (includePhoto) {
      fieldsToUpload.push('photo');
    }

    if (fieldsToUpload.length === 0) return;

    setUploading(true);
    setUploadError(null);

    const result = await api.uploadToFamilySearch(dbId, personId, fieldsToUpload).catch(err => {
      setUploadError(err.message);
      return null;
    });

    if (result) {
      if (result.photoSynced) onPhotoSynced?.();

      if (result.success) {
        const photoNote = includePhoto ? ' (including photo)' : '';
        toast.success(`Successfully uploaded ${result.uploaded.length} field(s) to FamilySearch${photoNote}`);
        onClose();
      } else {
        const details = result.errors.map(({ field, error }) => field === '*' ? error : `${field}: ${error}`).join('\n');
        const summary = result.uploaded.length ? `Uploaded ${result.uploaded.length} field(s). Some changes failed.` : 'Upload failed.';
        setUploadError(details ? `${summary}\n${details}` : summary);
      }
    }

    setUploading(false);
  };

  const formatValue = (value: string | string[] | null): string => {
    if (value === null || value === undefined) return '(empty)';
    if (Array.isArray(value)) {
      return value.length > 0 ? value.join(', ') : '(none)';
    }
    return value || '(empty)';
  };

  const selectedCount = selectedFields.size + (includePhoto ? 1 : 0);
  const uploadableCount = comparison?.differences.filter(d => d.canUpload).length ?? 0;

  return (
    <AccessibleDialog open labelledBy={titleId} initialFocusRef={closeRef} canClose={!uploading} onClose={onClose}>
      <div className="bg-app-card rounded-lg border border-app-border shadow-xl max-w-2xl w-full max-h-[80vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-app-border">
          <h2 id={titleId} className="text-lg font-semibold text-app-text flex items-center gap-2">
            <Upload size={20} className="text-sky-500" />
            Upload to FamilySearch
          </h2>
          <button
            type="button"
            ref={closeRef}
            aria-label="Close"
            disabled={uploading}
            onClick={onClose}
            className="p-2 -mr-2 rounded text-app-text-muted hover:text-app-text hover:bg-app-hover transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {/* Refresh button at top */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-4 border-b border-app-border">
            <span className="text-sm text-app-text-muted">
              Refresh to get latest data from FamilySearch
            </span>
            <button
              onClick={handleRefresh}
              disabled={refreshing || loading || uploading}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-sm bg-app-bg border border-app-border rounded hover:bg-app-card hover:border-sky-500/50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              {refreshing ? 'Refreshing...' : 'Refresh from FamilySearch'}
            </button>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={32} className="animate-spin text-sky-500" />
              <span className="ml-3 text-app-text-muted">Comparing local data with FamilySearch...</span>
            </div>
          ) : needsRefresh ? (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <div className="text-center">
                <RefreshCw size={48} className="mx-auto text-app-text-muted mb-4" />
                <p className="text-app-text mb-2">No cached FamilySearch data available</p>
                <p className="text-sm text-app-text-muted mb-4">
                  Click &quot;Refresh from FamilySearch&quot; above to fetch the latest data.
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="flex items-center gap-3 p-4 bg-app-error/10 rounded-lg text-app-error">
              <AlertCircle size={20} />
              <span>{error}</span>
            </div>
          ) : comparison && comparison.differences.length === 0 && !(comparison.photo?.localPhotoUrl && comparison.photo?.photoDiffers) ? (
            <div className="flex items-center gap-3 p-4 bg-app-success/10 rounded-lg text-app-success">
              <Check size={20} />
              <span>Local data matches FamilySearch. Nothing to upload.</span>
            </div>
          ) : comparison ? (
            <div className="space-y-4">
              <p className="text-sm text-app-text-muted">
                The following fields differ between your local data and FamilySearch.
                Select the fields you want to upload.
              </p>

              {/* Photo Comparison */}
              {photo?.localPhotoUrl && (
                <label
                  className={`block p-3 rounded-lg border ${
                    includePhoto
                      ? 'bg-sky-500/10 border-sky-500/30'
                      : 'bg-app-bg border-app-border hover:border-sky-500/30'
                  } cursor-pointer`}
                >
                  <span className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 shrink-0 accent-sky-600"
                      aria-label={`Profile Photo, Local photo, FamilySearch ${photo.fsHasPhoto ? 'has a photo' : 'has no photo'}`}
                      checked={includePhoto}
                      disabled={uploading || !canUploadPhoto}
                      onChange={event => setUploadPhoto(event.target.checked)}
                    />

                    {/* Photo Content */}
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 mb-2">
                        <Camera size={16} className="text-app-accent" />
                        <span className="font-medium text-app-text">Profile Photo</span>
                        {photo.photoDiffers && (
                          <span className="text-xs px-1.5 py-0.5 bg-amber-500/20 text-app-warning dark:text-amber-400 rounded">
                            Different from FS
                          </span>
                        )}
                      </span>

                      {/* Photo Preview */}
                      <span className="flex items-center gap-4">
                        {/* Local Photo */}
                        <span className="text-center">
                          <span className="text-xs text-app-text-subtle block mb-1">Local</span>
                          <img
                            src={`${BASE_URL}${photo.localPhotoUrl}`}
                            alt="Local photo"
                            className="w-16 h-16 rounded object-cover border border-app-success"
                          />
                        </span>

                        <ArrowRight size={16} className="text-app-text-subtle" />

                        {/* FamilySearch Photo */}
                        <span className="text-center">
                          <span className="text-xs text-app-text-subtle block mb-1">FamilySearch</span>
                          {photo.fsHasPhoto ? (
                            <span className="w-16 h-16 rounded bg-app-bg border border-app-border flex items-center justify-center">
                              <span className="text-xs text-app-text-muted">Has photo</span>
                            </span>
                          ) : (
                            <span className="w-16 h-16 rounded bg-app-bg border border-app-border flex items-center justify-center">
                              <User size={24} className="text-app-text-subtle" />
                            </span>
                          )}
                        </span>
                      </span>
                    </span>
                  </span>
                </label>
              )}

              {/* Select All */}
              {uploadableCount > 0 && (
                <div className="flex items-center gap-2 pb-2 border-b border-app-border">
                  <button
                    type="button"
                    onClick={toggleAll}
                    disabled={uploading}
                    className="text-sm text-app-accent hover:underline"
                  >
                    {selectedFields.size === uploadableCount ? 'Deselect All' : 'Select All'}
                  </button>
                  <span className="text-sm text-app-text-muted">
                    ({selectedFields.size} of {uploadableCount} selected)
                  </span>
                </div>
              )}

              {/* Differences List */}
              <div className="space-y-3">
                {comparison.differences.map(diff => (
                  <label
                    key={diff.field}
                    className={`block p-3 rounded-lg border ${
                      diff.canUpload
                        ? selectedFields.has(diff.field)
                          ? 'bg-sky-500/10 border-sky-500/30'
                          : 'bg-app-bg border-app-border hover:border-sky-500/30'
                        : 'bg-app-bg border-app-border opacity-60'
                    } ${diff.canUpload ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                  >
                    <span className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0 accent-sky-600"
                        checked={selectedFields.has(diff.field)}
                        disabled={!diff.canUpload || uploading}
                        onChange={() => toggleField(diff.field)}
                      />

                      {/* Content */}
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2 mb-1">
                          <span className="font-medium text-app-text">{diff.label}</span>
                          {!diff.canUpload && (
                            <span className="text-xs px-1.5 py-0.5 bg-app-warning/20 text-app-warning rounded">
                              Read-only
                            </span>
                          )}
                        </span>

                        {/* Values comparison */}
                        <span className="flex flex-col sm:flex-row sm:items-center gap-2 text-sm">
                          <span className="flex-1 min-w-0 break-words">
                            <span className="text-app-text-subtle">Local: </span>
                            <span className="text-app-success">{formatValue(diff.localValue)}</span>
                          </span>
                          <ArrowRight size={16} className="text-app-text-subtle flex-shrink-0 rotate-90 sm:rotate-0" />
                          <span className="flex-1 min-w-0 break-words">
                            <span className="text-app-text-subtle">FamilySearch: </span>
                            <span className="text-app-text-muted">{formatValue(diff.fsValue)}</span>
                          </span>
                        </span>
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {uploadError && (
          <p role="alert" className="px-6 py-3 text-sm whitespace-pre-line text-app-error bg-app-error/10">
            {uploadError}
          </p>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-app-border bg-app-bg/50">
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="px-4 py-2 text-app-text-muted hover:text-app-text transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleUpload}
            disabled={uploading || refreshing || loading || Boolean(error) || needsRefresh || selectedCount === 0}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-600 text-white rounded hover:bg-sky-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {uploading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Uploading...
              </>
            ) : (
              <>
                <ArrowRight size={16} />
                Upload {selectedCount > 0 ? `(${selectedCount})` : ''}
              </>
            )}
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
}
