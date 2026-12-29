import { spawn } from 'node:child_process';

export const DEFAULT_AI_TIMEOUT_MS = 300_000;
export const MAX_AI_TIMEOUT_MS = 2_147_483_647;

export interface AiProvider {
  id: string;
  name: string;
  type: 'api' | 'cli';
  enabled: boolean;
  command?: string | null;
  args?: string[];
  endpoint?: string | null;
  apiKey?: string;
  models?: string[];
  defaultModel?: string | null;
  lightModel?: string | null;
  mediumModel?: string | null;
  heavyModel?: string | null;
  timeout?: number;
  envVars?: Record<string, string>;
  secretEnvVars?: string[];
  headlessArgs?: string[];
}

export function providerUrl(provider: AiProvider, suffix: string): string {
  if (!provider.endpoint) throw new Error('Set an endpoint for this API provider.');
  return `${provider.endpoint.replace(/\/+$/, '')}${suffix}`;
}

export function providerHeaders(provider: AiProvider): Record<string, string> {
  return provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {};
}

export function redactProviderKey(provider: AiProvider, text: string): string {
  return provider.apiKey ? text.replaceAll(provider.apiKey, '[redacted]') : text;
}

export function runAiCommand(
  provider: AiProvider,
  args: string[],
  signal: AbortSignal,
  onText: (text: string) => void,
): Promise<number | null> {
  signal.throwIfAborted();
  if (!provider.command) throw new Error('Set an executable for this command-line provider.');
  const child = spawn(provider.command, args, {
    env: { ...process.env, ...provider.envVars },
    shell: false,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });

  return new Promise((resolve, reject) => {
    let killTimer: NodeJS.Timeout | undefined;
    let spawnError: Error | undefined;

    const stop = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      child.stdout.destroy();
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
      killTimer.unref();
    };

    child.stdout.setEncoding('utf8').on('data', onText);
    child.once('error', (error: NodeJS.ErrnoException) => {
      spawnError = error.code === 'ENOENT'
        ? new Error('AI provider executable was not found.')
        : new Error('Unable to start the AI provider executable.');
    });
    child.once('close', (code, exitSignal) => {
      if (killTimer) clearTimeout(killTimer);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (spawnError) reject(spawnError);
      else if (exitSignal) reject(new Error(`AI provider exited with signal ${exitSignal}.`));
      else resolve(code);
    });
    signal.addEventListener('abort', stop, { once: true });
  });
}

export async function readChatStream(body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let pending = '';

  const handleLine = (line: string): boolean => {
    if (!line.startsWith('data:')) return false;
    const data = line.slice(5).trim();
    if (!data) return false;
    if (data === '[DONE]') return true;

    let chunk: { error?: unknown; choices?: Array<{ delta?: { content?: unknown } }> } | null;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new Error('AI provider sent an invalid streaming response.');
    }
    if (chunk?.error) throw new Error('AI provider reported an error during streaming.');
    const text = chunk?.choices?.[0]?.delta?.content;
    if (typeof text === 'string' && text) onText(text);
    return false;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        if (handleLine(line)) return;
      }
      if (done) {
        handleLine(pending);
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
