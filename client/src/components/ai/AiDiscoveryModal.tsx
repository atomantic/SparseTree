import { useState, useEffect, useId, useRef } from 'react';
import { X, Sparkles, Check, Loader2, ChevronDown, ChevronUp, ThumbsDown } from '../../lib/icons';
import { Link } from '../../lib/router';
import { api } from '../../services/api';
import type { DiscoveryResult, DiscoveryCandidate, DismissedCandidate } from '../../services/api';
import toast from 'react-hot-toast';
import { AccessibleDialog } from '../ui/AccessibleDialog';

interface AiDiscoveryModalProps {
  dbId: string;
  onClose: () => void;
  onComplete: () => void;
}

export function AiDiscoveryModal({ dbId, onClose, onComplete }: AiDiscoveryModalProps) {
  const headingId = useId();
  const sampleSizeId = useId();
  const maxGenerationsId = useId();
  const customPromptId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'running' | 'completed' | 'error'>('idle');
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [selectedCandidates, setSelectedCandidates] = useState<Set<string>>(new Set());
  const [expandedCandidates, setExpandedCandidates] = useState<Set<string>>(new Set());
  const [dismissedThisSession, setDismissedThisSession] = useState<Set<string>>(new Set());
  const [dismissedCount, setDismissedCount] = useState(0);
  const [dismissedCandidates, setDismissedCandidates] = useState<DismissedCandidate[]>([]);
  const [dismissedLoading, setDismissedLoading] = useState(false);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [confirmRestoreAll, setConfirmRestoreAll] = useState(false);
  const [pendingPersonActions, setPendingPersonActions] = useState<Set<string>>(new Set());
  const [dismissingBatch, setDismissingBatch] = useState(false);
  const [restoringAll, setRestoringAll] = useState(false);
  const dismissedRequest = useRef(0);
  const [sampleSize, setSampleSize] = useState(200);
  const [excludeBiblical, setExcludeBiblical] = useState(true);
  const [maxGenerations, setMaxGenerations] = useState<number | undefined>(undefined);
  const [customPrompt, setCustomPrompt] = useState('');
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDismissed = async () => {
    const request = ++dismissedRequest.current;
    setDismissedLoading(true);
    setDismissedError(null);
    try {
      const data = await api.getDismissedCandidates(dbId);
      if (request !== dismissedRequest.current) return;
      setDismissedCandidates(data.dismissed);
      setDismissedCount(data.count);
    } catch (err) {
      if (request === dismissedRequest.current) {
        setDismissedError(err instanceof Error ? err.message : 'Could not load dismissed suggestions.');
        setShowDismissed(true);
      }
    } finally {
      if (request === dismissedRequest.current) setDismissedLoading(false);
    }
  };

  // Load the list and count together so the displayed count stays consistent.
  useEffect(() => {
    void loadDismissed();
  }, [dbId]);

  const runQuickDiscovery = async () => {
    setStatus('running');
    setError(null);
    setActionError(null);

    api.quickDiscovery(dbId, sampleSize, { excludeBiblical, maxGenerations, customPrompt: customPrompt || undefined })
      .then(data => {
        setResult(data);
        setStatus('completed');
        // Pre-select high confidence candidates
        const highConfidence = data.candidates
          .filter(c => c.confidence === 'high')
          .map(c => c.personId);
        setSelectedCandidates(new Set(highConfidence));
      })
      .catch(err => {
        setError(err.message);
        setStatus('error');
      });
  };

  const toggleCandidate = (personId: string) => {
    const newSelected = new Set(selectedCandidates);
    if (newSelected.has(personId)) {
      newSelected.delete(personId);
    } else {
      newSelected.add(personId);
    }
    setSelectedCandidates(newSelected);
  };

  const toggleExpanded = (personId: string) => {
    const newExpanded = new Set(expandedCandidates);
    if (newExpanded.has(personId)) {
      newExpanded.delete(personId);
    } else {
      newExpanded.add(personId);
    }
    setExpandedCandidates(newExpanded);
  };

  const selectAll = () => {
    setSelectedCandidates(new Set(visibleCandidates.map(c => c.personId)));
  };

  const selectNone = () => {
    setSelectedCandidates(new Set());
  };

  const applySelected = async () => {
    if (!result) return;

    setApplying(true);
    setActionError(null);
    const candidatesToApply = visibleCandidates.filter(c => selectedCandidates.has(c.personId));

    api.applyDiscoveryBatch(dbId, candidatesToApply)
      .then(data => {
        toast.success(`Added ${data.applied} ancestors to favorites`);
        onComplete();
        onClose();
      })
      .catch(err => setActionError(`Failed to apply: ${err.message}`))
      .finally(() => {
        setApplying(false);
      });
  };

  const dismissCandidate = async (candidate: DiscoveryCandidate) => {
    if (pendingPersonActions.has(candidate.personId)) return;
    setActionError(null);
    setPendingPersonActions(prev => new Set([...prev, candidate.personId]));
    api.dismissDiscoveryCandidate(dbId, candidate.personId, candidate.whyInteresting, candidate.suggestedTags)
      .then(() => {
        setDismissedThisSession(prev => new Set([...prev, candidate.personId]));
        setDismissedCount(prev => prev + 1);
        // Remove from selected if it was selected
        setSelectedCandidates(prev => {
          const next = new Set(prev);
          next.delete(candidate.personId);
          return next;
        });
        toast.success(`Dismissed "${candidate.name}". It will not be suggested again unless restored.`);
        void loadDismissed();
      })
      .catch(err => setActionError(`Failed to dismiss: ${err.message}`))
      .finally(() => setPendingPersonActions(prev => { const next = new Set(prev); next.delete(candidate.personId); return next; }));
  };

  const dismissUnselected = async () => {
    if (!result || dismissingBatch) return;

    const candidatesToDismiss = result.candidates.filter(
      c => !selectedCandidates.has(c.personId) && !dismissedThisSession.has(c.personId) && !pendingPersonActions.has(c.personId)
    );

    if (candidatesToDismiss.length === 0) {
      setActionError('No candidates to dismiss');
      return;
    }

    setActionError(null);
    setDismissingBatch(true);
    api.dismissDiscoveryBatch(dbId, candidatesToDismiss.map(c => ({
      personId: c.personId,
      whyInteresting: c.whyInteresting,
      suggestedTags: c.suggestedTags,
    })))
      .then(data => {
        const dismissedIds = candidatesToDismiss.map(c => c.personId);
        setDismissedThisSession(prev => new Set([...prev, ...dismissedIds]));
        setDismissedCount(prev => prev + data.dismissed);
        toast.success(`Dismissed ${data.dismissed} candidates. They will not be suggested again unless restored.`);
        void loadDismissed();
      })
      .catch(err => setActionError(`Failed to dismiss: ${err.message}`))
      .finally(() => setDismissingBatch(false));
  };

  const restoreCandidate = async (personId: string) => {
    setActionError(null);
    setPendingPersonActions(prev => new Set([...prev, personId]));
    try {
      await api.restoreDismissed(dbId, personId);
      await loadDismissed();
      setDismissedThisSession(prev => { const next = new Set(prev); next.delete(personId); return next; });
      toast.success('Suggestion restored. It can appear in your next discovery run.');
    } catch (err) {
      setActionError(`Failed to restore suggestion: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPendingPersonActions(prev => { const next = new Set(prev); next.delete(personId); return next; });
    }
  };

  const restoreAll = async () => {
    setRestoringAll(true);
    setActionError(null);
    try {
      await api.clearDismissed(dbId);
      await loadDismissed();
      setDismissedThisSession(new Set());
      setConfirmRestoreAll(false);
      toast.success('All dismissed suggestions restored. They can appear in your next discovery run.');
    } catch (err) {
      setActionError(`Failed to restore all suggestions: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRestoringAll(false);
    }
  };

  // Filter out dismissed candidates from display
  const visibleCandidates = result?.candidates.filter(c => !dismissedThisSession.has(c.personId)) || [];

  const getConfidenceColor = (confidence: 'high' | 'medium' | 'low') => {
    switch (confidence) {
      case 'high': return 'bg-green-500/20 text-green-400 border-green-500/30';
      case 'medium': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      case 'low': return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  return (
    <AccessibleDialog open labelledBy={headingId} initialFocusRef={closeRef} onClose={onClose}>
      <div className="bg-app-card border border-app-border rounded-lg w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-app-border">
          <div className="flex items-center gap-2">
            <Sparkles className="text-app-accent" size={20} />
            <h2 id={headingId} className="text-lg font-semibold text-app-text">AI Ancestor Discovery</h2>
          </div>
          <button
            type="button"
            ref={closeRef}
            aria-label="Close"
            onClick={onClose}
            className="p-1 text-app-text-muted hover:text-app-text transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {status === 'idle' && (
            <div className="space-y-4">
              <p className="text-app-text-secondary">
                Use AI to analyze your family tree and discover interesting ancestors worth
                adding to your favorites. The AI will look for notable occupations, unusual
                life stories, significant migrations, and connections to historical events.
              </p>
              <p className="text-app-text-secondary">
                Details of the selected ancestors are sent to your active AI provider.
                People who may be living are left out.
              </p>

              {(dismissedCount > 0 || dismissedLoading || dismissedError) && (
                <section className="rounded-lg border border-app-border bg-app-bg p-3 space-y-3" aria-label="Dismissed suggestions">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-app-text-secondary">{dismissedCount} dismissed</p>
                    <button type="button" className="text-sm text-app-accent hover:underline" onClick={() => setShowDismissed(value => !value)}>
                      {showDismissed ? 'Hide dismissed' : 'View dismissed'}
                    </button>
                  </div>
                  {showDismissed && (
                    <div className="space-y-3">
                      {dismissedLoading && <p className="text-sm text-app-text-muted">Loading dismissed suggestions…</p>}
                      {dismissedError && (
                        <div role="alert" className="space-y-2 text-sm text-app-error">
                          <p>Could not load dismissed suggestions: {dismissedError}</p>
                          <button type="button" onClick={() => void loadDismissed()} className="underline">Retry</button>
                        </div>
                      )}
                      {!dismissedLoading && dismissedCandidates.map(candidate => (
                        <div key={candidate.personId} className="flex items-start justify-between gap-3 border-t border-app-border pt-3">
                          <div className="min-w-0">
                            <Link to={`/person/${dbId}/${candidate.personId}`} className="font-medium text-app-text hover:text-app-accent">{candidate.name}</Link>
                            <p className="text-sm text-app-text-secondary mt-1">{candidate.aiReason || 'No reason recorded.'}</p>
                            <time className="text-xs text-app-text-muted" dateTime={candidate.dismissedAt}>{new Date(candidate.dismissedAt).toLocaleDateString()}</time>
                          </div>
                          <button type="button" disabled={pendingPersonActions.has(candidate.personId) || restoringAll} onClick={() => void restoreCandidate(candidate.personId)} className="shrink-0 px-3 py-1.5 text-sm rounded border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50">
                            {pendingPersonActions.has(candidate.personId) ? 'Working…' : 'Restore'}
                          </button>
                        </div>
                      ))}
                      {dismissedCandidates.length > 0 && !confirmRestoreAll && (
                        <button type="button" disabled={restoringAll || pendingPersonActions.size > 0} onClick={() => setConfirmRestoreAll(true)} className="text-sm text-app-accent hover:underline disabled:opacity-50">Restore all</button>
                      )}
                      {confirmRestoreAll && (
                        <div className="rounded border border-app-border p-3 space-y-2" role="group" aria-label="Confirm restore all">
                          <p className="text-sm text-app-text">Restore all {dismissedCount} dismissed suggestions?</p>
                          <div className="flex gap-2">
                            <button type="button" disabled={restoringAll} onClick={() => void restoreAll()} className="px-3 py-1.5 text-sm rounded bg-app-accent text-white disabled:opacity-50">{restoringAll ? 'Restoring…' : 'Confirm restore all'}</button>
                            <button type="button" disabled={restoringAll} onClick={() => setConfirmRestoreAll(false)} className="px-3 py-1.5 text-sm rounded border border-app-border text-app-text">Cancel</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              <div className="bg-app-bg border border-app-border rounded-lg p-4 space-y-4">
                <div>
                  <label htmlFor={sampleSizeId} className="block text-sm font-medium text-app-text mb-2">
                    Sample Size
                  </label>
                  <div className="flex items-center gap-4">
                    <input
                      id={sampleSizeId}
                      type="range"
                      min="50"
                      max="2000"
                      step="50"
                      value={sampleSize}
                      onChange={e => setSampleSize(parseInt(e.target.value))}
                      className="flex-1"
                    />
                    <span className="text-app-text-muted w-24 text-right">{sampleSize} people</span>
                  </div>
                  <p className="text-xs text-app-text-subtle mt-2">
                    Prioritizes ancestors with biographical information and listed occupations.
                  </p>
                </div>

                <label className="flex items-center gap-2 text-sm text-app-text cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="Exclude biblical and ancient characters"
                    checked={excludeBiblical}
                    onChange={e => setExcludeBiblical(e.target.checked)}
                    className="rounded border-app-border"
                  />
                  Exclude biblical/ancient characters
                  <span className="text-app-text-subtle">(born before 500 AD)</span>
                </label>

                <div>
                  <label htmlFor={maxGenerationsId} className="block text-sm font-medium text-app-text mb-2">
                    Max Generations
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id={maxGenerationsId}
                      type="number"
                      min="1"
                      max="100"
                      value={maxGenerations ?? ''}
                      onChange={e => setMaxGenerations(e.target.value ? parseInt(e.target.value) : undefined)}
                      placeholder="All"
                      className="w-24 px-3 py-1.5 text-sm border border-app-border rounded-md bg-app-bg text-app-text placeholder-app-text-subtle"
                    />
                    <span className="text-sm text-app-text-muted">
                      {maxGenerations ? `Up to ${maxGenerations} generations from root` : 'Search all generations'}
                    </span>
                  </div>
                  <p className="text-xs text-app-text-subtle mt-1">
                    Limit discovery to ancestors within a specific number of generations.
                  </p>
                </div>

                <div>
                  <label htmlFor={customPromptId} className="block text-sm font-medium text-app-text mb-2">
                    Custom Search (optional)
                  </label>
                  <textarea
                    id={customPromptId}
                    value={customPrompt}
                    onChange={e => setCustomPrompt(e.target.value)}
                    placeholder="e.g., Find ancestors accused of witchcraft, or who served in the Revolutionary War..."
                    className="w-full px-3 py-2 text-sm border border-app-border rounded-md bg-app-bg text-app-text placeholder-app-text-subtle resize-none"
                    rows={2}
                  />
                  <p className="text-xs text-app-text-subtle mt-1">
                    Give the AI specific criteria to look for in your ancestors.
                  </p>
                </div>
              </div>

              <button
                onClick={runQuickDiscovery}
                className="w-full py-3 bg-app-accent text-white rounded-lg hover:bg-app-accent-hover transition-colors flex items-center justify-center gap-2"
              >
                <Sparkles size={18} />
                Start Discovery
              </button>
            </div>
          )}

          {status === 'running' && (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 size={48} className="animate-spin text-app-accent mb-4" />
              <p className="text-app-text-secondary text-center">
                Analyzing {sampleSize} ancestors for interesting stories...
              </p>
              <p className="text-app-text-subtle text-sm mt-2">
                This may take a minute or two
              </p>
            </div>
          )}

          {status === 'error' && (
            <div className="space-y-4">
              <div role="alert" className="bg-app-error/10 border border-app-error/30 rounded-lg p-4">
                <p className="text-app-error">{error}</p>
              </div>
              <button
                onClick={() => setStatus('idle')}
                className="w-full py-2 bg-app-border text-app-text rounded hover:bg-app-hover transition-colors"
              >
                Try Again
              </button>
            </div>
          )}

          {status === 'completed' && result && (
            <div className="space-y-4">
              {visibleCandidates.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-app-text-muted">
                    {dismissedThisSession.size > 0
                      ? `All ${result.candidates.length} candidates have been dismissed.`
                      : 'No particularly interesting ancestors were found in this sample.'}
                  </p>
                  <p className="text-app-text-subtle text-sm mt-2">
                    {dismissedCount > 0 && `${dismissedCount} candidates previously dismissed. `}
                    Try increasing the sample size or running discovery again.
                  </p>
                  <button
                    onClick={() => setStatus('idle')}
                    className="mt-4 px-4 py-2 bg-app-border text-app-text rounded hover:bg-app-hover transition-colors"
                  >
                    Run Again
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <p className="text-app-text-secondary">
                      Found <span className="text-app-accent font-medium">{result.candidates.length}</span> interesting
                      ancestors out of {result.totalAnalyzed} analyzed.
                      {dismissedThisSession.size > 0 && (
                        <span className="text-app-text-muted ml-2">
                          ({dismissedThisSession.size} dismissed this session)
                        </span>
                      )}
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={selectAll}
                        className="text-xs text-app-accent hover:underline"
                      >
                        Select All
                      </button>
                      <span className="text-app-text-subtle">|</span>
                      <button
                        onClick={selectNone}
                        className="text-xs text-app-text-muted hover:underline"
                      >
                        Select None
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {visibleCandidates.map(candidate => (
                      <div
                        key={candidate.personId}
                        className={`border rounded-lg transition-colors ${
                          selectedCandidates.has(candidate.personId)
                            ? 'border-app-accent bg-app-accent/5'
                            : 'border-app-border bg-app-bg'
                        }`}
                      >
                        <div
                          className="flex items-start gap-3 p-3 cursor-pointer"
                          onClick={() => toggleCandidate(candidate.personId)}
                        >
                          {/* Checkbox */}
                          <div className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center flex-shrink-0 ${
                            selectedCandidates.has(candidate.personId)
                              ? 'bg-app-accent border-app-accent'
                              : 'border-app-border'
                          }`}>
                            {selectedCandidates.has(candidate.personId) && (
                              <Check size={14} className="text-white" />
                            )}
                          </div>

                          {/* Info */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Link
                                to={`/person/${dbId}/${candidate.personId}`}
                                onClick={(e: React.MouseEvent) => e.stopPropagation()}
                                className="font-medium text-app-text hover:text-app-accent transition-colors"
                              >
                                {candidate.name}
                              </Link>
                              <span className="text-app-text-muted text-sm">{candidate.lifespan}</span>
                              <span className={`px-2 py-0.5 text-xs rounded border ${getConfidenceColor(candidate.confidence)}`}>
                                {candidate.confidence}
                              </span>
                            </div>
                            <p className="text-sm text-app-text-secondary mt-1">
                              {candidate.whyInteresting}
                            </p>
                            <div className="flex flex-wrap gap-1 mt-2">
                              {candidate.suggestedTags.map(tag => (
                                <span
                                  key={tag}
                                  className="px-2 py-0.5 bg-app-accent/10 text-app-accent rounded text-xs"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          </div>

                          {/* Action buttons */}
                          <div className="flex items-center gap-1">
                            {/* Dismiss button */}
                            <button
                              disabled={pendingPersonActions.has(candidate.personId)}
                              onClick={e => {
                                e.stopPropagation();
                                dismissCandidate(candidate);
                              }}
                              className="p-1 text-app-text-muted hover:text-red-400 transition-colors disabled:opacity-50"
                              title="Not interesting - dismiss"
                              aria-label={`Dismiss ${candidate.name}`}
                            >
                              <ThumbsDown size={16} />
                            </button>
                            {/* Expand toggle */}
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                toggleExpanded(candidate.personId);
                              }}
                              className="p-1 text-app-text-muted hover:text-app-text transition-colors"
                            >
                              {expandedCandidates.has(candidate.personId) ? (
                                <ChevronUp size={16} />
                              ) : (
                                <ChevronDown size={16} />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Expanded details */}
                        {expandedCandidates.has(candidate.personId) && (
                          <div className="px-3 pb-3 pl-11 text-sm text-app-text-muted space-y-1">
                            {candidate.birthPlace && (
                              <p>Birth: {candidate.birthPlace}</p>
                            )}
                            {candidate.deathPlace && (
                              <p>Death: {candidate.deathPlace}</p>
                            )}
                            {candidate.occupations && candidate.occupations.length > 0 && (
                              <p>Occupations: {candidate.occupations.join(', ')}</p>
                            )}
                            {candidate.bio && (
                              <p className="text-app-text-subtle line-clamp-3">{candidate.bio}</p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {status === 'completed' && actionError && (
          <p role="alert" className="px-4 pb-3 text-sm text-app-error">{actionError}</p>
        )}
        {status === 'idle' && actionError && <p role="alert" className="px-4 pb-3 text-sm text-app-error">{actionError}</p>}

        {/* Footer */}
        {status === 'completed' && result && visibleCandidates.length > 0 && (
          <div className="p-4 border-t border-app-border flex items-center justify-between flex-wrap gap-2">
            <span className="text-app-text-muted">
              {selectedCandidates.size} of {visibleCandidates.length} selected
            </span>
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => setStatus('idle')}
                className="px-4 py-2 bg-app-border text-app-text rounded hover:bg-app-hover transition-colors"
              >
                Run Again
              </button>
              <button
                onClick={dismissUnselected}
                disabled={selectedCandidates.size === visibleCandidates.length || dismissingBatch}
                className="px-4 py-2 bg-red-500/20 text-red-400 border border-red-500/30 rounded hover:bg-red-500/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                title="Dismiss all unselected candidates"
              >
                <ThumbsDown size={16} />
                {dismissingBatch ? 'Dismissing…' : `Dismiss ${visibleCandidates.length - selectedCandidates.size} Unselected`}
              </button>
              <button
                onClick={applySelected}
                disabled={selectedCandidates.size === 0 || applying}
                className="px-4 py-2 bg-app-accent text-white rounded hover:bg-app-accent-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {applying ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Applying...
                  </>
                ) : (
                  <>
                    <Check size={16} />
                    Add to Favorites
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </AccessibleDialog>
  );
}
