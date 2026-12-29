import { BASE_URL } from './api';

export interface AIProvider {
  id: string;
  name: string;
  type: 'cli' | 'api';
  command?: string | null;
  args?: string[];
  endpoint?: string | null;
  models?: string[];
  defaultModel?: string | null;
  lightModel?: string | null;
  mediumModel?: string | null;
  heavyModel?: string | null;
  timeout?: number;
  enabled: boolean;
  hasApiKey: boolean;
}

export type AIProviderInput = Omit<AIProvider, 'id' | 'hasApiKey'> & { apiKey?: string };

export interface AIProviderList {
  providers: AIProvider[];
  activeProvider: string | null;
}

interface ProviderTestResult {
  success: boolean;
  error?: string;
  version?: string;
  models?: string[];
}

export interface AIRun {
  id: string;
  prompt: string;
  providerName: string;
  startTime: string;
  success: boolean | null;
  error: string | null;
}

async function request(path: string, options?: RequestInit) {
  const response = await fetch(`${BASE_URL}${path}`, options);
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return response;
}

async function json<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await request(path, options);
  return response.json();
}

function body(method: 'POST' | 'PUT', data: object, signal?: AbortSignal): RequestInit {
  return { method, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

const providerPath = (id: string) => `/providers/${encodeURIComponent(id)}`;
const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;

export const aiProvidersApi = {
  listProviders: (signal: AbortSignal) => json<AIProviderList>('/providers', { signal }),
  createProvider: (input: AIProviderInput) => json<AIProvider>('/providers', body('POST', input)),
  updateProvider: (id: string, input: Partial<AIProviderInput>) =>
    json<AIProvider>(providerPath(id), body('PUT', input)),
  setActive: (id: string) => json<AIProvider>('/providers/active', body('PUT', { id })),
  testProvider: (id: string) => json<ProviderTestResult>(`${providerPath(id)}/test`, { method: 'POST' }),
  refreshModels: (id: string) => json<AIProvider>(`${providerPath(id)}/refresh-models`, { method: 'POST' }),
  deleteProvider: (id: string) => request(providerPath(id), { method: 'DELETE' }),

  listRuns: (signal: AbortSignal) => json<{ runs: AIRun[]; total: number }>('/runs?limit=20', { signal }),
  startRun: (providerId: string, prompt: string, signal: AbortSignal) =>
    json<{ runId: string }>('/runs', body('POST', { providerId, prompt }, signal)),
  getRun: (id: string, signal: AbortSignal) =>
    json<AIRun & { isActive: boolean }>(runPath(id), { signal, cache: 'no-store' }),
  getOutput: async (id: string, signal: AbortSignal) =>
    (await request(`${runPath(id)}/output`, { signal })).text(),
  stopRun: (id: string, signal: AbortSignal) => request(`${runPath(id)}/stop`, { method: 'POST', signal }),
  deleteRun: (id: string) => request(runPath(id), { method: 'DELETE' }),
};
