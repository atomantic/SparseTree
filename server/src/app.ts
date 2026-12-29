import { createServerApp, jsonBody, staticFiles, type ServerApp, type Router } from './lib/http.ts';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createAccessBoundary, createCorsBoundary, createRequestOriginCheck, resolveAccessConfig } from './middleware/accessBoundary.ts';
import { apiNotFound } from './middleware/apiNotFound.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { requestLogger } from './middleware/requestLogger.ts';
import { requestTimeout, resolveRouterTimeout } from './middleware/requestTimeout.ts';
import { aiDiscoveryRouter } from './routes/ai-discovery.routes.ts';
import { createAiProvidersRouter } from './routes/ai-providers.routes.ts';
import { createAiRunsRouter } from './routes/ai-runs.routes.ts';
import { ancestryHintsRouter } from './routes/ancestry-hints.routes.ts';
import { ancestryTreeRouter } from './routes/ancestry-tree.routes.ts';
import { ancestryUpdateRouter } from './routes/ancestry-update.routes.ts';
import { auditorRouter } from './routes/auditor.routes.ts';
import { verificationRouter } from './routes/verification.routes.ts';
import { augmentationRouter } from './routes/augmentation.routes.ts';
import { browserRouter } from './routes/browser.routes.ts';
import { databaseRoutes } from './routes/database.routes.ts';
import { deathsRouter } from './routes/deaths.routes.ts';
import { exportRoutes } from './routes/export.routes.ts';
import { favoritesRouter } from './routes/favorites.routes.ts';
import { gedcomRouter } from './routes/gedcom.routes.ts';
import { indexerRoutes } from './routes/indexer.routes.ts';
import { integrityRouter } from './routes/integrity.routes.ts';
import { mapRouter } from './routes/map.routes.ts';
import { pathRoutes } from './routes/path.routes.ts';
import { personRoutes } from './routes/person.routes.ts';
import { providerRouter } from './routes/provider.routes.ts';
import { searchRoutes } from './routes/search.routes.ts';
import { syncRouter } from './routes/sync.routes.ts';
import { testRunnerRouter } from './routes/test-runner.routes.ts';
import { logger } from './lib/logger.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.join(__dirname, '..', '..', 'client', 'dist');
const CLIENT_DIST_ALT = path.join(__dirname, '..', '..', '..', 'client', 'dist');

const findClientDist = (): string => (
  existsSync(CLIENT_DIST) ? CLIENT_DIST : CLIENT_DIST_ALT
);

export interface CreateAppOptions {
  env?: NodeJS.ProcessEnv;
  clientDist?: string;
  routers?: Partial<Record<
    'databases' | 'persons' | 'search' | 'favorites' | 'aiDiscovery' | 'aiProviders' | 'aiRuns',
    Router
  >>;
}

export const createApp = ({
  env = process.env,
  clientDist = findClientDist(),
  routers = {},
}: CreateAppOptions = {}): ServerApp => {
  const access = resolveAccessConfig(env);
  const app = createServerApp();

  app.use(createRequestOriginCheck(access));
  app.use(createCorsBoundary(access.origins));
  // Gate every API handler before parsing bodies or starting work.
  app.use(createAccessBoundary(access.token));
  // GEDCOM files are sent whole as a JSON string; everything else keeps the 100 KB default.
  app.use('/api/gedcom', jsonBody({ limit: 50 * 1024 * 1024 }));
  app.use(jsonBody());
  app.use((req, res, next) => {
    requestTimeout(resolveRouterTimeout(req.path))(req, res, next);
  });
  app.use(requestLogger);

  app.use('/api/providers', routers.aiProviders ?? createAiProvidersRouter());
  app.use('/api/runs', routers.aiRuns ?? createAiRunsRouter());

  app.use('/api/databases', routers.databases ?? databaseRoutes);
  app.use('/api/persons', routers.persons ?? personRoutes);
  app.use('/api/search', routers.search ?? searchRoutes);
  app.use('/api/path', pathRoutes);
  app.use('/api/indexer', indexerRoutes);
  app.use('/api/export', exportRoutes);
  app.use('/api/browser', browserRouter);
  app.use('/api/augment', augmentationRouter);
  app.use('/api/scrape-providers', providerRouter);
  app.use('/api/gedcom', gedcomRouter);
  app.use('/api/sync', syncRouter);
  app.use('/api/favorites', routers.favorites ?? favoritesRouter);
  app.use('/api/ancestry-tree', ancestryTreeRouter);
  app.use('/api/ai-discovery', routers.aiDiscovery ?? aiDiscoveryRouter);
  app.use('/api/test-runner', testRunnerRouter);
  app.use('/api/integrity', integrityRouter);
  app.use('/api/ancestry-hints', ancestryHintsRouter);
  app.use('/api/ancestry-update', ancestryUpdateRouter);
  app.use('/api/map', mapRouter);
  app.use('/api/audit', auditorRouter);
  app.use('/api/verify', verificationRouter);
  app.use('/api/deaths', deathsRouter);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api', apiNotFound);

  if (existsSync(clientDist)) {
    app.use(staticFiles(clientDist));
    app.get('/{*splat}', (_req, res) => {
      return res.sendFile(path.join(clientDist, 'index.html'));
    });
    logger.ok('server', 'Serving built UI from client/dist');
  }

  app.use(errorHandler);

  return app;
};
