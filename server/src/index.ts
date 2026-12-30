import { createServer } from 'http';
import { browserService } from './services/browser.service.ts';
import { postgresService } from './db/postgres.service.ts';
import { logger } from './lib/logger.ts';
import { createApp } from './app.ts';
import { isQueryStoreUnavailable } from './services/database.service.ts';
import { createAuditPersistence } from './services/audit-persistence.ts';
import { startServer } from './startup.ts';
import { testRunnerService } from './services/test-runner.service.ts';

const app = createApp();
const httpServer = createServer(app);

const PORT = parseInt(process.env.PORT || '6374', 10);

const HOST = process.env.HOST || 'localhost';

const shutdown = () => {
  logger.warn('server', 'Shutting down gracefully...');
  const timeout = setTimeout(() => {
    void postgresService.closeDb().finally(() => process.exit(1));
  }, 5000);
  // Test runs lead their own process group, so they outlive the server unless stopped
  void testRunnerService.shutdown()
    .catch((error: Error) => logger.error('server', `Could not stop the test run: ${error.message}`))
    .then(() => {
      httpServer.close(() => {
        clearTimeout(timeout);
        void postgresService.closeDb().then(() => process.exit(0), () => process.exit(1));
      });
    });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

void startServer({
  httpServer,
  runMigrations: async () => {
    if (!postgresService.isConfigured()) {
      return { applied: [], skipped: [], unavailable: true };
    }
    try {
      return await postgresService.initDb();
    } catch (error) {
      if (!isQueryStoreUnavailable(error)) throw error;
      return { applied: [], skipped: [], unavailable: true };
    }
  },
  recoverAudits: createAuditPersistence(postgresService).recoverAtStartup,
  closeDatabase: postgresService.closeDb,
  autoConnectToBrowser: () => browserService.autoConnectIfEnabled(),
  logger,
  host: HOST,
  port: PORT,
}).catch(() => {
  process.exitCode = 1;
});
