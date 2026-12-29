import { useEffect, useId, useState } from 'react';
import toast from 'react-hot-toast';
import { ProviderForm } from '../components/ai/ProviderForm';
import { RunPrompt } from '../components/ai/RunPrompt';
import { AccessibleDialog } from '../components/ui/AccessibleDialog';
import { aiProvidersApi, type AIProvider, type AIProviderInput, type AIProviderList, type AIRun } from '../services/ai-providers-api';

const buttonClass = 'rounded-lg border border-app-border px-3 py-1.5 text-sm hover:bg-app-hover disabled:opacity-50';
const primaryButtonClass = 'rounded-lg bg-app-accent px-4 py-2 text-white hover:bg-app-accent-hover disabled:opacity-50';

type DeleteTarget = { kind: 'provider' | 'run'; id: string; label: string };

export function AIProvidersPage() {
  const deletionTitleId = useId();
  const [providers, setProviders] = useState<AIProviderList>();
  const [runs, setRuns] = useState<AIRun[]>();
  const [providerError, setProviderError] = useState('');
  const [runListError, setRunListError] = useState('');
  const [providerRevision, setProviderRevision] = useState(0);
  const [runRevision, setRunRevision] = useState(0);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [editing, setEditing] = useState<AIProvider | null | undefined>();
  const [deletion, setDeletion] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showRunner, setShowRunner] = useState(false);
  const [activeRun, setActiveRun] = useState<string | null>(null);
  const activeProvider = providers?.providers.find(provider => provider.id === providers.activeProvider);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    aiProvidersApi.listProviders(signal).then(data => {
      if (signal.aborted) return;
      setProviders(data);
      setProviderError('');
    }).catch((error: Error) => {
      if (!signal.aborted) setProviderError(error.message);
    }).finally(() => {
      if (!signal.aborted) setProvidersLoading(false);
    });
    return () => controller.abort();
  }, [providerRevision]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    aiProvidersApi.listRuns(signal).then(data => {
      if (signal.aborted) return;
      setRuns(data.runs);
      setRunListError('');
    }).catch((error: Error) => {
      if (!signal.aborted) setRunListError(error.message);
    });
    return () => controller.abort();
  }, [runRevision]);

  function refreshProviders() {
    setProvidersLoading(true);
    setProviderRevision(value => value + 1);
  }

  function refreshRuns() {
    setRunRevision(value => value + 1);
  }

  async function updateProvider(action: () => Promise<unknown>) {
    setProviderBusy(true);
    await action().then(refreshProviders).catch((error: Error) => toast.error(error.message));
    setProviderBusy(false);
  }

  async function testProvider(provider: AIProvider) {
    setProviderBusy(true);
    await aiProvidersApi.testProvider(provider.id).then(result => {
      if (!result.success) {
        toast.error(result.error || 'Provider test failed.');
        return;
      }
      const detail = result.version || (result.models ? `${result.models.length} models available` : '');
      toast.success(detail ? `${provider.name} is reachable. ${detail}` : `${provider.name} is reachable.`);
    }).catch((error: Error) => toast.error(error.message));
    setProviderBusy(false);
  }

  async function saveProvider(input: AIProviderInput) {
    if (editing) await aiProvidersApi.updateProvider(editing.id, input);
    else await aiProvidersApi.createProvider(input);
    refreshProviders();
    setEditing(undefined);
  }

  async function confirmDelete() {
    if (!deletion) return;
    setDeleting(true);
    const { id, kind } = deletion;
    const action = kind === 'provider' ? aiProvidersApi.deleteProvider(id) : aiProvidersApi.deleteRun(id);
    await action.then(() => {
      if (kind === 'provider') refreshProviders();
      else refreshRuns();
      setDeletion(null);
    }).catch((error: Error) => toast.error(error.message));
    setDeleting(false);
  }

  return (
    <div className="space-y-6 p-4 text-app-text sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-app-text">AI Providers</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setShowRunner(value => !value)} aria-expanded={showRunner} className={primaryButtonClass}>
            {showRunner ? 'Hide Runner' : 'Run Prompt'}
          </button>
          <button type="button" onClick={() => setEditing(null)} disabled={providerBusy || providersLoading} className={buttonClass}>
            Add Provider
          </button>
        </div>
      </header>

      <RunPrompt provider={activeProvider} hidden={!showRunner} onActiveRun={setActiveRun} onRunFinished={refreshRuns} />

      {providerError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-app-error-text">
          <p>Could not load providers. {providerError}</p>
          <button type="button" onClick={refreshProviders} disabled={providersLoading} className={buttonClass}>Retry</button>
        </div>
      )}
      {providersLoading && !providers && <p role="status">Loading providers…</p>}
      {providers?.providers.length === 0 && <p className="text-app-text-muted">No AI providers configured.</p>}
      {providers && providers.providers.length > 0 && (
        <ul aria-label="AI providers" className="grid gap-3 lg:grid-cols-2">
          {providers.providers.map(provider => {
            const active = provider.id === providers.activeProvider;
            const disabled = providerBusy || providersLoading;
            return (
              <li key={provider.id} className="min-w-0 space-y-3 rounded-xl border border-app-border bg-app-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-all text-lg font-semibold">{provider.name}</h2>
                  {active && <span className="rounded-full bg-app-accent-subtle px-2 py-0.5 text-xs text-app-accent-text">Active</span>}
                  {!provider.enabled && <span className="text-xs text-app-text-muted">Disabled</span>}
                </div>
                <div className="space-y-1 break-words text-sm text-app-text-muted">
                  <p>{provider.type === 'cli' ? 'CLI' : 'API'} · {provider.type === 'cli' ? provider.command : provider.endpoint}</p>
                  {!!provider.models?.length && <p>Models: {provider.models.join(', ')}</p>}
                  {provider.defaultModel && <p>Default: {provider.defaultModel}</p>}
                  {provider.lightModel && <p>Light: {provider.lightModel}</p>}
                  {provider.mediumModel && <p>Medium: {provider.mediumModel}</p>}
                  {provider.heavyModel && <p>Heavy: {provider.heavyModel}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {!active && (
                    <button type="button" className={buttonClass} disabled={disabled || !provider.enabled} onClick={() => updateProvider(() => aiProvidersApi.setActive(provider.id))}>
                      Set Active
                    </button>
                  )}
                  <button type="button" className={buttonClass} disabled={disabled} onClick={() => updateProvider(() => aiProvidersApi.updateProvider(provider.id, { enabled: !provider.enabled }))}>
                    {provider.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button type="button" className={buttonClass} disabled={disabled} onClick={() => testProvider(provider)}>Test</button>
                  {provider.type === 'api' && (
                    <button type="button" className={buttonClass} disabled={disabled} onClick={() => updateProvider(() => aiProvidersApi.refreshModels(provider.id))}>
                      Refresh Models
                    </button>
                  )}
                  <button type="button" className={buttonClass} disabled={disabled} onClick={() => setEditing(provider)}>Edit</button>
                  <button type="button" className={`${buttonClass} text-app-error-text`} disabled={disabled} onClick={() => setDeletion({ kind: 'provider', id: provider.id, label: provider.name })}>
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Recent Runs</h2>
        {runListError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-app-error-text">
            <p>Could not load recent runs. {runListError}</p>
            <button type="button" onClick={refreshRuns} className={buttonClass}>Retry</button>
          </div>
        )}
        {!runs && !runListError && <p role="status">Loading recent runs…</p>}
        {runs?.length === 0 && <p className="text-app-text-muted">No recent runs.</p>}
        {runs && runs.length > 0 && (
          <ul className="divide-y divide-app-border rounded-xl border border-app-border bg-app-card">
            {runs.map(run => (
              <li key={run.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="break-words text-sm font-medium">{run.prompt}</p>
                  <p className="text-sm text-app-text-muted">
                    {run.providerName} · {new Date(run.startTime).toLocaleString()} · {
                      run.success === true ? 'Completed' : run.success === false ? 'Failed' : 'Pending'
                    }
                  </p>
                  {run.error && <p className="break-words text-sm text-app-error-text">{run.error}</p>}
                </div>
                <button
                  type="button" aria-label={`Delete run: ${run.prompt}`} disabled={run.id === activeRun}
                  className={`${buttonClass} shrink-0 text-app-error-text`}
                  onClick={() => setDeletion({ kind: 'run', id: run.id, label: run.prompt })}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing !== undefined && <ProviderForm provider={editing} onSave={saveProvider} onClose={() => setEditing(undefined)} />}
      <AccessibleDialog open={deletion !== null} labelledBy={deletionTitleId} canClose={!deleting} onClose={() => setDeletion(null)}>
        {deletion && (
          <div className="w-full max-w-md space-y-4 rounded-xl border border-app-border bg-app-card p-5 text-app-text shadow-xl">
            <h2 id={deletionTitleId} className="text-lg font-semibold">Delete {deletion.kind}?</h2>
            <p className="break-words text-app-text-muted">{deletion.label}</p>
            <div className="flex justify-end gap-2">
              <button type="button" className={buttonClass} disabled={deleting} onClick={() => setDeletion(null)}>Cancel</button>
              <button type="button" className={`${buttonClass} text-app-error-text`} disabled={deleting} onClick={confirmDelete}>
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        )}
      </AccessibleDialog>
    </div>
  );
}
