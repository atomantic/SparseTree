import { Router, type Response } from 'express';
import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { MAX_AI_TIMEOUT_MS } from '../services/ai-provider-transport.js';
import { aiProvidersService } from '../services/ai-providers.service.js';
import { aiRunner } from '../services/ai-runner.service.js';

const runInput = z.object({
  providerId: z.string().min(1, 'providerId is required'),
  prompt: z.string().min(1, 'prompt is required'),
  model: z.string().optional(),
  timeout: z.number().int().positive().max(MAX_AI_TIMEOUT_MS).optional(),
});

const missing = (res: Response) => res.status(404).json({ error: 'Run not found' });
const positiveInt = (value: unknown, fallback: number) => {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
};

export function createAiRunsRouter(providers = aiProvidersService, runner: typeof aiRunner = aiRunner) {
  const router = Router();
  const debug = () => process.env.ENABLE_AI_DEBUG === '1';
  const visible = async (id: string) => {
    const metadata = await runner.get(id);
    return metadata && (metadata.source !== 'ai-discovery' || debug()) ? metadata : null;
  };

  router.get('/', async (req, res) => {
    const { limit, offset, source } = req.query;
    res.json(await runner.list(
      positiveInt(limit, 50), positiveInt(offset, 0), typeof source === 'string' ? source : 'all', debug(),
    ));
  });

  router.post('/', async (req, res) => {
    const input = runInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: input.error.issues[0].message });
      return;
    }
    const { providerId, prompt, model, timeout } = input.data;
    const provider = await providers.get(providerId);
    if (!provider) {
      res.status(404).json({ error: 'Provider not found' });
      return;
    }
    if (!provider.enabled) {
      res.status(400).json({ error: 'Provider is disabled' });
      return;
    }

    const { runId, metadata, started, done } = runner.run({ provider, prompt, model, timeoutMs: timeout });
    void done.catch(() => logger.error('ai-runs', `Failed to store AI run ${runId}`));
    await started;
    res.status(202).json({ runId, status: 'started', metadata });
  });

  router.get('/:id', async (req, res) => {
    const run = await visible(req.params.id);
    if (!run) return missing(res);
    res.json({ ...run, isActive: runner.isActive(req.params.id) });
  });

  for (const part of ['output', 'prompt'] as const) {
    router.get(`/:id/${part}`, async (req, res) => {
      if (!await visible(req.params.id)) return missing(res);
      const content = await runner[part](req.params.id);
      if (content === null) return missing(res);
      res.type('text/plain').send(content);
    });
  }

  router.post('/:id/stop', async (req, res) => {
    if (!await visible(req.params.id) || !runner.stop(req.params.id)) {
      res.status(404).json({ error: 'Run not found or not active' });
      return;
    }
    res.json({ success: true });
  });

  router.delete('/:id', async (req, res) => {
    if (!await visible(req.params.id) || !await runner.remove(req.params.id)) return missing(res);
    res.sendStatus(204);
  });

  return router;
}
