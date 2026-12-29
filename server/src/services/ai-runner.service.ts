import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_AI_TIMEOUT_MS, providerHeaders, providerUrl, readChatStream, redactProviderKey, runAiCommand,
  type AiProvider,
} from './ai-provider-transport.ts';
import { AI_DATA_DIR, createAiProvidersService } from './ai-providers.service.ts';

interface RunOptions {
  provider: AiProvider;
  model?: string;
  prompt: string;
  source?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onText?: (text: string) => void;
  persist?: boolean;
}

interface RunMetadata {
  id: string;
  type: 'ai';
  providerId: string;
  providerName: string;
  model: string | null;
  source: string;
  prompt: string;
  startTime: string;
  endTime: string | null;
  duration: number | null;
  exitCode: number | null;
  success: boolean | null;
  error: string | null;
  outputSize: number;
}

interface RunResult {
  metadata: RunMetadata;
  output: string;
}

const isRunId = (id: string) => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id);

function retryTime(value: string | null, now: number): number {
  const header = value?.trim();
  if (!header) return now + 60_000;
  if (/^\d+$/.test(header)) {
    const time = now + Number(header) * 1000;
    return time <= 8.64e15 ? time : now + 60_000;
  }
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(date, now) : now + 60_000;
}

async function missingAsNull<T>(operation: Promise<T>): Promise<T | null> {
  return operation.catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
}

export function createAiRunner(dataDir = AI_DATA_DIR) {
  const runsDir = path.join(dataDir, 'runs');
  const providers = createAiProvidersService(dataDir);
  const active = new Map<string, { controller: AbortController; done: Promise<RunResult> }>();
  const retryAfter = new Map<string, number>();

  function rateLimitError(until: number) {
    return new Error(`AI provider rate limited. Retry after ${new Date(until).toISOString()}.`);
  }

  async function executeApi(
    provider: AiProvider,
    model: string | null,
    prompt: string,
    signal: AbortSignal,
    onText: (text: string) => void,
  ): Promise<void> {
    const url = providerUrl(provider, '/chat/completions');
    const retryKey = JSON.stringify([provider.id, url]);
    const blocked = retryAfter.get(retryKey);
    if (blocked !== undefined && blocked > Date.now()) throw rateLimitError(blocked);
    if (blocked !== undefined) retryAfter.delete(retryKey);

    const response = await fetch(url, {
      method: 'POST',
      headers: { ...providerHeaders(provider), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: true }),
      redirect: 'error',
      signal,
    }).catch(() => {
      signal.throwIfAborted();
      throw new Error('AI provider API is not reachable.');
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 429) {
        const until = retryTime(response.headers.get('Retry-After'), Date.now());
        const retry = Math.max(until, retryAfter.get(retryKey) ?? 0);
        retryAfter.set(retryKey, retry);
        throw rateLimitError(retry);
      }
      throw new Error(`AI provider API returned HTTP ${response.status}.`);
    }

    if (!response.body) throw new Error('AI provider sent no response body.');
    await readChatStream(response.body, onText);
  }

  function run({
    provider, model, prompt, source = 'devtools', timeoutMs = provider.timeout || DEFAULT_AI_TIMEOUT_MS,
    signal, onText, persist = true,
  }: RunOptions) {
    const runId = randomUUID();
    const directory = path.join(runsDir, runId);
    const start = Date.now();
    const selectedModel = model || provider.defaultModel || null;
    const safePrompt = redactProviderKey(provider, prompt);
    const metadata: RunMetadata = {
      id: runId, type: 'ai', providerId: provider.id, providerName: redactProviderKey(provider, provider.name),
      model: selectedModel && redactProviderKey(provider, selectedModel),
      source, prompt: safePrompt.slice(0, 500), startTime: new Date(start).toISOString(),
      endTime: null, duration: null, exitCode: null, success: null, error: null, outputSize: 0,
    };
    const controller = new AbortController();
    const cancel = () => controller.abort(new Error('AI run cancelled.'));
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();

    const timeout = setTimeout(() => controller.abort(new Error(`AI run timed out after ${timeoutMs}ms.`)), timeoutMs);
    timeout.unref();

    const writePrivate = (name: string, text: string) =>
      writeFile(path.join(directory, name), text, { mode: 0o600 });

    let created = false;
    const started = (async () => {
      if (!persist) return;
      await mkdir(runsDir, { recursive: true, mode: 0o700 });
      await mkdir(directory, { mode: 0o700 });
      created = true;
      await writePrivate('prompt.txt', safePrompt);
      await writePrivate('output.txt', '');
      await writePrivate('metadata.json', JSON.stringify(metadata, null, 2));
    })();

    const done = started.then(async (): Promise<RunResult> => {
      let output = '';
      const append = (text: string) => { output += text; };
      try {
        controller.signal.throwIfAborted();
        if (!provider.enabled) throw new Error('Provider is disabled.');
        if (provider.type === 'cli') {
          metadata.exitCode = await runAiCommand(provider, [...(provider.args ?? []), prompt], controller.signal, append);
          if (metadata.exitCode !== 0) throw new Error(`AI provider exited with code ${metadata.exitCode}.`);
        } else {
          await executeApi(provider, selectedModel, prompt, controller.signal, append);
        }
        controller.signal.throwIfAborted();
        metadata.success = true;
      } catch (error) {
        metadata.success = false;
        const cause = controller.signal.aborted ? controller.signal.reason : error;
        const text = cause instanceof Error ? cause.message : 'Unknown AI run error.';
        metadata.error = redactProviderKey(provider, text);
      }
      output = redactProviderKey(provider, output);
      metadata.endTime = new Date().toISOString();
      metadata.duration = Date.now() - start;
      metadata.outputSize = Buffer.byteLength(output);
      if (persist) {
        await writePrivate('output.txt', output);
        await writePrivate('metadata.tmp', JSON.stringify(metadata, null, 2));
        await rename(path.join(directory, 'metadata.tmp'), path.join(directory, 'metadata.json'));
      }
      onText?.(output);
      return { metadata, output };
    }).catch(async error => {
      if (created) await rm(directory, { recursive: true, force: true });
      throw error;
    }).finally(() => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      active.delete(runId);
    });

    active.set(runId, { controller, done });
    return { runId, metadata: { ...metadata }, started, done };
  }

  async function read(id: string, file: 'metadata.json' | 'output.txt' | 'prompt.txt') {
    if (!isRunId(id)) return null;
    return missingAsNull(readFile(path.join(runsDir, id, file), 'utf8'));
  }

  async function getMetadata(id: string) {
    const raw = await read(id, 'metadata.json');
    if (raw === null) return null;
    try {
      const metadata = JSON.parse(raw) as (RunMetadata & { workspacePath?: string }) | null;
      return metadata?.id === id ? metadata : null;
    } catch {
      return null;
    }
  }

  async function get(id: string): Promise<RunMetadata | null> {
    const metadata = await getMetadata(id);
    if (!metadata) return null;
    const { type, providerId, providerName, model, source, prompt, startTime, endTime, duration,
      exitCode, success, error, outputSize } = metadata;
    // Old toolkit metadata can contain raw provider errors. Expose only the run fields the app uses.
    const provider = metadata.workspacePath !== undefined ? await providers.get(providerId) : null;
    return {
      id, type, providerId, providerName, model, source, startTime, endTime, duration, exitCode, success, outputSize,
      prompt: provider ? redactProviderKey(provider, prompt ?? '') : prompt,
      error: provider && error ? redactProviderKey(provider, error) : error,
    };
  }

  async function readTranscript(id: string, file: 'output.txt' | 'prompt.txt') {
    const metadata = await getMetadata(id);
    if (!metadata) return null;
    const text = await read(id, file);
    if (text === null || metadata.workspacePath === undefined) return text;
    const provider = await providers.get(metadata.providerId);
    return provider ? redactProviderKey(provider, text) : text;
  }

  function stop(id: string): boolean {
    const running = active.get(id);
    if (!running) return false;
    running.controller.abort(new Error('AI run cancelled.'));
    return true;
  }

  return {
    run,
    stop,
    async list(limit = 50, offset = 0, source = 'all', includeDiscovery = true) {
      const entries = await missingAsNull(readdir(runsDir, { withFileTypes: true })) ?? [];
      const runs: RunMetadata[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const run = await get(entry.name);
        if (!run || (!includeDiscovery && run.source === 'ai-discovery')) continue;
        if (source === 'all' || (run.source || 'devtools') === source) runs.push(run);
      }
      runs.sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
      return { total: runs.length, runs: runs.slice(offset, offset + limit) };
    },
    get,
    output: (id: string) => readTranscript(id, 'output.txt'),
    prompt: (id: string) => readTranscript(id, 'prompt.txt'),
    isActive: (id: string) => active.has(id),
    async remove(id: string): Promise<boolean> {
      const running = active.get(id);
      if (running) {
        stop(id);
        await running.done.catch(() => undefined);
      }
      if (!await getMetadata(id)) return false;
      return (await missingAsNull(rm(path.join(runsDir, id), { recursive: true }))) !== null;
    },
  };
}

export const aiRunner = createAiRunner();
