import { Router, type Response } from 'express';
import { z } from 'zod';
import { MAX_AI_TIMEOUT_MS } from '../services/ai-provider-transport.js';
import { aiProvidersService, publicAiProvider } from '../services/ai-providers.service.js';

const endpoint = z.string().refine(value => {
  const url = URL.parse(value);
  return url !== null && ['http:', 'https:'].includes(url.protocol)
    && !url.username && !url.password && !url.search && !url.hash;
}, 'Enter an HTTP or HTTPS API base URL.');

const providerInput = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  type: z.enum(['api', 'cli']),
  command: z.string().nullable().optional(),
  args: z.array(z.string()).optional(),
  endpoint: endpoint.nullable().optional(),
  apiKey: z.string().optional(),
  models: z.array(z.string()).optional(),
  defaultModel: z.string().nullable().optional(),
  lightModel: z.string().nullable().optional(),
  mediumModel: z.string().nullable().optional(),
  heavyModel: z.string().nullable().optional(),
  timeout: z.number().int().positive().max(MAX_AI_TIMEOUT_MS).optional(),
  enabled: z.boolean().optional(),
  envVars: z.record(z.string(), z.string()).optional(),
  secretEnvVars: z.array(z.string()).optional(),
  headlessArgs: z.array(z.string()).optional(),
});
const providerCreate = providerInput.extend({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i).optional(),
});
const providerPatch = providerInput.partial();

export function createAiProvidersRouter(service = aiProvidersService) {
  const router = Router();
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
    const input = providerCreate.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: input.error.issues[0].message });
      return;
    }
    send(res, await service.create(input.data), 201);
  });

  router.put('/:id', async (req, res) => {
    const input = providerPatch.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: input.error.issues[0].message });
      return;
    }
    send(res, await service.update(req.params.id, input.data));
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
