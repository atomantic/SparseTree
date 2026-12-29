import { createRouter, type Response } from '../lib/http.ts';
import { MAX_AI_TIMEOUT_MS } from '../services/ai-provider-transport.ts';
import { aiProvidersService, publicAiProvider } from '../services/ai-providers.service.ts';

type ProviderInput = {
  name: string; type: 'api' | 'cli'; command?: string | null; args?: string[]; endpoint?: string | null;
  apiKey?: string; models?: string[]; defaultModel?: string | null; lightModel?: string | null;
  mediumModel?: string | null; heavyModel?: string | null; timeout?: number; enabled?: boolean;
  envVars?: Record<string, string>; secretEnvVars?: string[]; headlessArgs?: string[]; id?: string;
};
const providerFields = ['name', 'type', 'command', 'args', 'endpoint', 'apiKey', 'models', 'defaultModel',
  'lightModel', 'mediumModel', 'heavyModel', 'timeout', 'enabled', 'envVars', 'secretEnvVars', 'headlessArgs', 'id'] as const;

function validateProvider(value: unknown, create: boolean): { data?: Partial<ProviderInput>; error?: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'Invalid input' };
  const source = value as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  for (const key of providerFields) {
    if (key === 'id' && !create) continue;
    const field = source[key];
    if (field === undefined) {
      if (create && (key === 'name' || key === 'type')) return { error: key === 'name' ? 'Invalid input: expected string, received undefined' : 'Invalid option' };
      continue;
    }
    if (key === 'name') {
      if (typeof field !== 'string') return { error: 'Invalid input: expected string, received number' };
      data.name = field.trim();
      if (!data.name) return { error: 'Name is required' };
    } else if (key === 'type') {
      if (field !== 'api' && field !== 'cli') return { error: 'Invalid option' };
      data.type = field;
    } else if (key === 'command' || key === 'defaultModel' || key === 'lightModel' || key === 'mediumModel' || key === 'heavyModel') {
      if (field !== null && typeof field !== 'string') return { error: 'Invalid input' };
      data[key] = field;
    } else if (key === 'endpoint') {
      if (field === null) data.endpoint = null;
      else if (typeof field !== 'string') return { error: 'Invalid input' };
      else {
        const url = URL.parse(field);
        if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
          return { error: 'Enter an HTTP or HTTPS API base URL.' };
        }
        data.endpoint = field;
      }
    } else if (key === 'args' || key === 'models' || key === 'secretEnvVars' || key === 'headlessArgs') {
      if (!Array.isArray(field) || field.some(item => typeof item !== 'string')) return { error: 'Invalid input' };
      data[key] = field;
    } else if (key === 'apiKey') {
      if (typeof field !== 'string') return { error: 'Invalid input' };
      data.apiKey = field;
    } else if (key === 'timeout') {
      if (typeof field !== 'number' || !Number.isInteger(field) || field <= 0 || field > MAX_AI_TIMEOUT_MS) return { error: 'Invalid input' };
      data.timeout = field;
    } else if (key === 'enabled') {
      if (typeof field !== 'boolean') return { error: 'Invalid input' };
      data.enabled = field;
    } else if (key === 'envVars') {
      if (!field || typeof field !== 'object' || Array.isArray(field)
        || Object.values(field).some(item => typeof item !== 'string')) return { error: 'Invalid input' };
      data.envVars = field;
    } else if (key === 'id') {
      if (typeof field !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(field)) return { error: 'Invalid input' };
      data.id = field;
    }
  }
  return { data: data as Partial<ProviderInput> };
}

export function createAiProvidersRouter(service = aiProvidersService) {
  const router = createRouter();
  const send = (res: Response, provider: Awaited<ReturnType<typeof service.get>>, status = 200) => {
    if (provider) res.status(status).json(publicAiProvider(provider));
    else res.status(404).json({ error: 'Provider not found' });
  };

  router.get('/', async (_req, res) => {
    const { activeProvider, providers } = await service.list();
    res.json({ activeProvider, providers: providers.map(publicAiProvider) });
  });

  router.get('/active', async (_req, res) => {
    const provider = await service.getActive();
    res.json(provider ? publicAiProvider(provider) : null);
  });
  router.put('/active', async (req, res) => {
    const id: unknown = req.body?.id;
    if (typeof id !== 'string' || !id) {
      res.status(400).json({ error: 'Provider ID required' });
      return;
    }
    send(res, await service.setActive(id));
  });

  router.get('/:id', async (req, res) => {
    send(res, await service.get(req.params.id));
  });

  router.post('/', async (req, res) => {
    const input = validateProvider(req.body, true);
    if (input.error) {
      res.status(400).json({ error: input.error });
      return;
    }
    send(res, await service.create(input.data as Parameters<typeof service.create>[0]), 201);
  });

  router.put('/:id', async (req, res) => {
    const input = validateProvider(req.body, false);
    if (input.error) {
      res.status(400).json({ error: input.error });
      return;
    }
    send(res, await service.update(req.params.id, input.data as Parameters<typeof service.update>[1]));
  });

  router.delete('/:id', async (req, res) => {
    if (await service.remove(req.params.id)) res.sendStatus(204);
    else res.status(404).json({ error: 'Provider not found' });
  });

  router.post('/:id/test', async (req, res) => {
    res.json(await service.test(req.params.id));
  });

  router.post('/:id/refresh-models', async (req, res) => {
    const provider = await service.refreshModels(req.params.id);
    if (provider) send(res, provider);
    else res.status(404).json({ error: 'Provider not found or models could not be refreshed' });
  });

  return router;
}
