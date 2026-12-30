import { useState, useEffect, useId, useRef } from 'react';
import { X, Upload, Loader2, Check, AlertCircle, ArrowRight, Camera, User, Calendar, MapPin } from '../../lib/icons';
import toast from '../../lib/toast';
import { api, BASE_URL } from '../../services/api';
import type { FieldDifference, PhotoComparison } from '../../services/api';
import { AccessibleDialog } from '../ui/AccessibleDialog';

interface UploadToAncestryDialogProps {
  dbId: string;
  personId: string;
  onClose: () => void;
}

export function UploadToAncestryDialog({ dbId, personId, onClose }: UploadToAncestryDialogProps) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [differences, setDifferences] = useState<FieldDifference[]>([]);
  const [photo, setPhoto] = useState<PhotoComparison | null>(null);
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set());
  const requestRef = useRef(0);

  // Only the newest comparison may write; a person change or unmount invalidates older responses.
  const loadComparison = async (retryFields?: ReadonlySet<string>) => {
    const requestId = ++requestRef.current;
    const isCurrent = () => requestRef.current === requestId;
    setLoading(true);
    setError(null);

    const result = await api.compareForAncestryUpload(dbId, personId).catch(err => {
      if (isCurrent()) setError(err.message);
      return null;
    });
    if (!isCurrent()) return;

    if (result) {
      setDifferences(result.differences || []);
      setPhoto(result.photo);

      // Pre-select fields that have differences
      const preSelected = new Set<string>();
      for (const diff of result.differences || []) {
        if (diff.canUpload && diff.localValue && (!retryFields || retryFields.has(diff.field))) {
          preSelected.add(diff.field);
        }
      }
      // Leave replacement photos unselected.
      if (result.photo?.localPhotoUrl && result.photo.photoDiffers &&
          (retryFields ? retryFields.has('photo') : !result.photo.fsHasPhoto)) {
        preSelected.add('photo');
      }
      setSelectedFields(preSelected);
    }

    setLoading(false);
  };

  useEffect(() => {
    loadComparison();
    return () => { requestRef.current++; };
  }, [dbId, personId]);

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

  const handleUpload = async () => {
    if (selectedFields.size === 0) return;

    setUploading(true);
    setUploadError(null);

    const result = await api.uploadToAncestry(dbId, personId, Array.from(selectedFields)).catch(err => {
      setUploadError(err.message);
      return null;
    });

    if (result) {
      if (result.success) {
        const uploadedCount = result.uploaded.length;
        toast.success(`Successfully uploaded ${uploadedCount} field${uploadedCount > 1 ? 's' : ''} to Ancestry`);
        onClose();
      } else {
        const details = result.errors.map(({ field, error }) => field === '*' ? error : `${field}: ${error}`).join('\n');
        const summary = result.uploaded.length ? `Uploaded ${result.uploaded.length} field(s). Some changes failed.` : 'Upload failed.';
        setUploadError(details ? `${summary}\n${details}` : summary);
        if (result.uploaded.length > 0) {
          const retryFields = new Set(selectedFields);
          for (const field of result.uploaded) retryFields.delete(field);
          await loadComparison(retryFields);
        }
      }
    }

    setUploading(false);
  };

  const getFieldIcon = (field: string) => {
    if (field.includes('Date')) return <Calendar size={14} className="text-blue-500" />;
    if (field.includes('Place')) return <MapPin size={14} className="text-green-500" />;
    return null;
  };

  const hasNoDifferences = differences.length === 0 && (!photo || !photo.photoDiffers);
  const hasSelections = selectedFields.size > 0;

  return (
    <AccessibleDialog open labelledBy={titleId} initialFocusRef={closeRef} canClose={!uploading} onClose={onClose}>
      <div className="bg-app-card rounded-lg border border-app-border shadow-xl max-w-lg w-full max-h-[80vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-app-border">
          <h2 id={titleId} className="text-lg font-semibold text-app-text flex items-center gap-2">
            <Upload size={20} className="text-emerald-500" />
            Upload to Ancestry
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
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={32} className="animate-spin text-emerald-500" />
              <span className="ml-3 text-app-text-muted">Comparing with Ancestry...</span>
            </div>
          ) : error ? (
            <div className="flex flex-wrap items-center gap-3 p-4 bg-app-error/10 rounded-lg text-app-error">
              <AlertCircle size={20} />
              <span className="flex-1 min-w-0 break-words">{error}</span>
              <button
                type="button"
                onClick={() => loadComparison()}
                className="px-3 py-1.5 text-sm rounded border border-app-error/40 hover:bg-app-error/10 transition-colors"
              >
                Retry
              </button>
            </div>
          ) : hasNoDifferences ? (
            <div className="flex items-center gap-3 p-4 bg-app-success/10 rounded-lg text-app-success">
              <Check size={20} />
              <span>All data matches Ancestry. Nothing to upload.</span>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-app-text-muted">
                Select the data you want to upload to Ancestry.
              </p>

              {/* Field Differences */}
              {differences.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-medium text-app-text-subtle">Vital Information</h3>
                  {differences.map(diff => (
                    <label
                      key={diff.field}
                      className={`block p-3 rounded-lg border cursor-pointer transition-colors ${
                        selectedFields.has(diff.field)
                          ? 'bg-emerald-500/10 border-emerald-500/30'
                          : 'bg-app-bg border-app-border hover:border-emerald-500/30'
                      }`}
                    >
                      <span className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-5 shrink-0 accent-emerald-600"
                          checked={selectedFields.has(diff.field)}
                          disabled={!diff.canUpload || uploading}
                          onChange={() => toggleField(diff.field)}
                        />

                        {/* Field Content */}
                        <span className="flex-1 min-w-0">
                          <span className="flex items-center gap-2 mb-1">
                            {getFieldIcon(diff.field)}
                            <span className="font-medium text-app-text">{diff.label}</span>
                          </span>
                          <span className="flex flex-col sm:flex-row sm:items-center gap-2 text-sm">
                            <span className="text-app-success font-mono break-words min-w-0">
                              <span className="sr-only">Local: </span>
                              {(Array.isArray(diff.localValue) ? diff.localValue.join(', ') : diff.localValue) || '(empty)'}
                            </span>
                            <ArrowRight size={12} className="text-app-text-subtle flex-shrink-0 rotate-90 sm:rotate-0" />
                            <span className="text-app-text-muted font-mono break-words min-w-0">
                              <span className="sr-only">Ancestry: </span>
                              {(Array.isArray(diff.fsValue) ? diff.fsValue.join(', ') : diff.fsValue) || '(empty)'}
                            </span>
                          </span>
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}

              {/* Photo Comparison */}
              {photo?.localPhotoUrl && photo?.photoDiffers && (
                <div className="space-y-2">
                  <h3 className="text-sm font-medium text-app-text-subtle">Photo</h3>
                  <label
                    className={`block p-3 rounded-lg border cursor-pointer transition-colors ${
                      selectedFields.has('photo')
                        ? 'bg-emerald-500/10 border-emerald-500/30'
                        : 'bg-app-bg border-app-border hover:border-emerald-500/30'
                    }`}
                  >
                    <span className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0 accent-emerald-600"
                        aria-label={`Profile Photo, Local photo, Ancestry ${photo.fsHasPhoto ? 'has a photo' : 'has no photo'}`}
                        checked={selectedFields.has('photo')}
                        disabled={uploading}
                        onChange={() => toggleField('photo')}
                      />

                      {/* Photo Content */}
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2 mb-2">
                          <Camera size={16} className="text-emerald-500" />
                          <span className="font-medium text-app-text">Profile Photo</span>
                          <span className="text-xs px-1.5 py-0.5 bg-amber-500/20 text-app-warning dark:text-amber-400 rounded">
                            {photo.fsHasPhoto ? 'Different from Ancestry' : 'Not on Ancestry'}
                          </span>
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

                          {/* Ancestry Photo */}
                          <span className="text-center">
                            <span className="text-xs text-app-text-subtle block mb-1">Ancestry</span>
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
                </div>
              )}
            </div>
          )}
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
            disabled={uploading || loading || Boolean(error) || !hasSelections}
            className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded hover:bg-emerald-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {uploading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Uploading...
              </>
            ) : (
              <>
                <ArrowRight size={16} />
                Upload {selectedFields.size > 0 ? `(${selectedFields.size})` : ''}
              </>
            )}
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
}
