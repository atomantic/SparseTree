import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { aiProvidersApi, type AIProvider } from '../../services/ai-providers-api';

const POLL_INTERVAL_MS = 1000;
const FINALIZATION_TIMEOUT_MS = 30_000;

function nextPoll(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    function finish() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    const timer = window.setTimeout(finish, POLL_INTERVAL_MS);
    signal.addEventListener('abort', finish, { once: true });
  });
}

interface RunPromptProps {
  provider?: AIProvider;
  hidden: boolean;
  onActiveRun: (id: string | null) => void;
  onRunFinished: () => void;
}

export function RunPrompt({ provider, hidden, onActiveRun, onRunFinished }: RunPromptProps) {
  const promptId = useId();
  const request = useRef<AbortController | null>(null);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [stopError, setStopError] = useState('');
  const [output, setOutput] = useState<string | null>(null);
  const [runError, setRunError] = useState('');

  useEffect(() => () => request.current?.abort(), []);

  async function execute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || !provider?.enabled || !prompt.trim()) return;

    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setRunning(true);
    setOutput(null);
    setRunError('');
    setStopError('');
    setStopRequested(false);

    let started = false;
    let finalizingSince: number | undefined;
    try {
      const { runId: id } = await aiProvidersApi.startRun(provider.id, prompt, signal);
      if (signal.aborted) return;
      started = true;
      setRunId(id);
      onActiveRun(id);
      while (!signal.aborted) {
        await nextPoll(signal);
        if (signal.aborted) return;
        const run = await aiProvidersApi.getRun(id, signal);
        if (signal.aborted) return;
        if (run.isActive) {
          finalizingSince = undefined;
          continue;
        }

        // The runner clears isActive before writing the terminal metadata and output.
        if (typeof run.success !== 'boolean') {
          finalizingSince ??= Date.now();
          if (Date.now() - finalizingSince >= FINALIZATION_TIMEOUT_MS) {
            throw new Error('The run ended before its result became available.');
          }
          continue;
        }

        if (!run.success) setRunError(run.error || 'Run failed.');
        const text = await aiProvidersApi.getOutput(id, signal);
        if (!signal.aborted) setOutput(text);
        break;
      }
    } catch (error) {
      if (!signal.aborted) setRunError(current => current || (error as Error).message);
    } finally {
      request.current = null;
      if (!signal.aborted) {
        setRunning(false);
        setRunId(null);
        setStopping(false);
        setStopError('');
        onActiveRun(null);
        if (started) onRunFinished();
        controller.abort();
      }
    }
  }

  async function stop() {
    const controller = request.current;
    if (!runId || !controller || stopping || stopRequested) return;

    setStopping(true);
    setStopError('');
    const { signal } = controller;
    await aiProvidersApi.stopRun(runId, signal).then(() => {
      if (request.current === controller) setStopRequested(true);
    }).catch((error: Error) => {
      if (request.current === controller && !signal.aborted) setStopError(error.message);
    }).finally(() => {
      if (request.current === controller && !signal.aborted) setStopping(false);
    });
  }

  return (
    <section hidden={hidden} className="rounded-xl border border-app-border bg-app-card p-4">
      <h2 className="mb-2 text-lg font-semibold text-app-text">Run Prompt</h2>
      <form onSubmit={execute} className="space-y-3">
        <p className="text-sm text-app-text-muted">
          {provider?.enabled ? `Active provider: ${provider.name}` : 'Set an enabled provider as active to run a prompt.'}
        </p>
        <label htmlFor={promptId} className="block text-sm font-medium">Prompt</label>
        <textarea
          id={promptId} value={prompt} onChange={event => setPrompt(event.target.value)} rows={4} required
          className="block w-full rounded-lg border border-app-input-border bg-app-input-bg px-3 py-2 text-app-text"
        />
        <div className="flex items-center gap-2">
          <button
            type="submit" disabled={running || !provider?.enabled || !prompt.trim()}
            className="rounded-lg bg-app-accent px-4 py-2 text-white hover:bg-app-accent-hover disabled:opacity-50"
          >
            {running ? 'Running…' : 'Execute'}
          </button>
          {runId && (
            <button
              type="button" onClick={stop} disabled={stopping || stopRequested}
              className="rounded-lg border border-app-border px-4 py-2 text-app-error-text hover:bg-app-error-subtle disabled:opacity-50"
            >
              {stopping || stopRequested ? 'Stopping…' : 'Stop'}
            </button>
          )}
        </div>
      </form>
      {stopError && <p role="alert" className="mt-3 text-app-error-text">{stopError}</p>}
      {runError && <p role="alert" className="mt-3 text-app-error-text">{runError}</p>}
      {output !== null && (output || !runError) && (
        <div role="status" className="mt-4">
          <h3 className="mb-1 text-sm font-medium">Output</h3>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-app-bg p-3 text-sm">
            {output || 'The run returned no output.'}
          </pre>
        </div>
      )}
    </section>
  );
}
