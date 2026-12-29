import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../utils/paths.ts';
import {
  DEFAULT_AI_TIMEOUT_MS, providerHeaders, providerUrl, redactProviderKey, runAiCommand, type AiProvider,
} from './ai-provider-transport.ts';

export const AI_DATA_DIR = path.join(DATA_DIR, 'ai');
type ProviderFields = Omit<AiProvider, 'id' | 'enabled'> & { id?: string; enabled?: boolean };
type ProviderPatch = Partial<Omit<ProviderFields, 'id'>>;
type ProviderStore = { activeProvider: string | null; providers: Record<string, AiProvider> };

export function publicAiProvider(provider: AiProvider) {
  const { id, name, type, enabled, command, args, endpoint, models, defaultModel, lightModel, mediumModel,
    heavyModel, timeout, apiKey } = provider;
  return { id, name, type, enabled, command, args, endpoint, models, defaultModel, lightModel, mediumModel,
    heavyModel, timeout, hasApiKey: Boolean(apiKey) };
}

async function requestModels(provider: AiProvider, suffix: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(providerUrl(provider, suffix), {
    headers: providerHeaders(provider), redirect: 'error', signal,
  }).catch(() => { throw new Error('AI provider API is not reachable.'); });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`AI provider API returned HTTP ${response.status}.`);
  }
  return response.json().catch(() => { throw new Error('AI provider sent an invalid model list.'); });
}

function modelNames(value: unknown, field?: 'id' | 'name' | 'model'): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(entry => {
    const name: unknown = field ? entry?.[field] : entry;
    return typeof name === 'string' && name ? [name] : [];
  });
}

async function apiModels(provider: AiProvider, tryOllama = false): Promise<string[]> {
  const signal = AbortSignal.timeout(10_000);
  if (tryOllama && /ollama|:11434/i.test(provider.endpoint ?? '')) {
    const tags = await requestModels(provider, '/api/tags', signal).catch(() => null) as { models?: unknown } | null;
    const names = modelNames(tags?.models, 'name').concat(modelNames(tags?.models, 'model'));
    if (names.length) return [...new Set(names.map(name => redactProviderKey(provider, name)))];
  }
  const data = await requestModels(provider, '/models', signal) as { data?: unknown; models?: unknown } | null;
  return [...modelNames(data?.data, 'id'), ...modelNames(data?.models)].map(name => redactProviderKey(provider, name));
}

export function createAiProvidersService(dataDir = AI_DATA_DIR) {
  const file = path.join(dataDir, 'providers.json');
  let lastWrite: Promise<unknown> = Promise.resolve();

  async function read(): Promise<ProviderStore> {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { activeProvider: null, providers: {} };
      // A JSON parse error can include fragments of the saved key.
      if (error instanceof SyntaxError) throw new Error('AI provider settings contain invalid JSON.');
      throw error;
    }
  }

  async function save(data: ProviderStore): Promise<void> {
    const pending = `${file}.${randomUUID()}.tmp`;
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    try {
      await writeFile(pending, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
      await rename(pending, file);
    } finally {
      await rm(pending, { force: true });
    }
  }

  const getStored = (data: ProviderStore, id: string) => Object.hasOwn(data.providers, id) ? data.providers[id] : null;

  // Serialize each read/modify/write sequence so concurrent settings changes compose.
  function mutate<T>(operation: (data: ProviderStore) => T | null): Promise<T | null> {
    const result = lastWrite.then(async () => {
      const data = await read();
      const value = operation(data);
      if (value !== null) await save(data);
      return value;
    });
    lastWrite = result.catch(() => undefined);
    return result;
  }

  const get = async (id: string) => getStored(await read(), id);

  return {
    async list() {
      const data = await read();
      return { activeProvider: data.activeProvider, providers: Object.values(data.providers) };
    },
    get,
    async getActive() {
      const data = await read();
      return data.activeProvider ? getStored(data, data.activeProvider) : null;
    },
    setActive(id: string) {
      return mutate(data => {
        const provider = getStored(data, id);
        if (provider) data.activeProvider = id;
        return provider;
      });
    },
    create(input: ProviderFields) {
      return mutate(data => {
        const id = input.id ?? input.name.toLowerCase().replace(/[^a-z0-9]/g, '-');
        if (getStored(data, id)) throw Object.assign(new Error('Provider with this ID already exists'), { status: 409 });
        const provider: AiProvider = {
          command: null, args: [], endpoint: null, apiKey: '', models: [], defaultModel: null,
          lightModel: null, mediumModel: null, heavyModel: null, timeout: DEFAULT_AI_TIMEOUT_MS, enabled: true,
          ...input, id,
        };
        data.providers = { ...data.providers, [id]: provider };
        if (Object.keys(data.providers).length === 1) data.activeProvider = id;
        return provider;
      });
    },
    update(id: string, patch: ProviderPatch) {
      return mutate(data => {
        const previous = getStored(data, id);
        if (!previous) return null;
        const provider = { ...previous, ...patch, id };
        data.providers[id] = provider;
        return provider;
      });
    },
    async remove(id: string) {
      return Boolean(await mutate(data => {
        if (!getStored(data, id)) return null;
        delete data.providers[id];
        if (data.activeProvider === id) data.activeProvider = null;
        return true;
      }));
    },
    async test(id: string) {
      const provider = await get(id);
      if (!provider) return { success: false, error: 'Provider not found' };
      try {
        if (provider.type === 'api') {
          return { success: true, endpoint: provider.endpoint, models: await apiModels(provider) };
        }
        const signal = AbortSignal.timeout(5000);
        for (const arg of ['--version', '-v']) {
          let output = '';
          const code = await runAiCommand(provider, [arg], signal, text => { output += text; });
          if (code === 0) return { success: true, version: redactProviderKey(provider, output.trim()) || 'available' };
        }
        return { success: true, version: 'available' };
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    },
    async refreshModels(id: string) {
      const provider = await get(id);
      if (provider?.type !== 'api') return null;
      const models = await apiModels(provider, true).catch(() => []);
      if (!models.length) return null;
      return mutate(data => {
        const current = getStored(data, id);
        if (!current || current.type !== provider.type || current.endpoint !== provider.endpoint ||
          current.apiKey !== provider.apiKey) {
          return null;
        }
        const updated = { ...current, models };
        data.providers[id] = updated;
        return updated;
      });
    },
  };
}

export const aiProvidersService = createAiProvidersService();
