import { EventEmitter } from 'events';
import type { Server } from 'http';
import { startServer } from '../../../server/src/startup.js';

function createServerStub(onListen?: () => void) {
  const server = new EventEmitter() as Server & { listen: ReturnType<typeof vi.fn> };
  server.listen = vi.fn((_port: number, _host: string, callback: () => void) => {
    onListen?.();
    callback();
    return server;
  });
  return server;
}

function createLogger() {
  return {
    start: vi.fn(),
    ok: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  };
}

describe('startServer', () => {
  it('waits for migrations and audit recovery before reporting readiness', async () => {
    let resolveMigrations!: (result: { applied: string[]; skipped: string[] }) => void;
    const runMigrations = vi.fn(() => new Promise<{ applied: string[]; skipped: string[] }>((resolve) => {
      resolveMigrations = resolve;
    }));
    const events: string[] = [];
    const httpServer = createServerStub(() => events.push('listen'));
    const logger = createLogger();
    logger.start.mockImplementation(() => events.push('ready'));
    const autoConnectToBrowser = vi.fn(() => events.push('browser'));
    const recoverAudits = vi.fn(async () => { events.push('recover'); });
    const startup = startServer({
      httpServer,
      runMigrations,
      recoverAudits,
      closeDatabase: vi.fn(),
      autoConnectToBrowser,
      logger,
      host: 'localhost',
      port: 6374,
    });

    expect(runMigrations).toHaveBeenCalledOnce();
    expect(recoverAudits).not.toHaveBeenCalled();
    expect(httpServer.listen).not.toHaveBeenCalled();
    expect(logger.start).not.toHaveBeenCalled();

    resolveMigrations({ applied: ['001_initial'], skipped: [] });
    await startup;

    expect(httpServer.listen).toHaveBeenCalledWith(6374, 'localhost', expect.any(Function));
    expect(events).toEqual(['recover', 'listen', 'ready', 'browser']);
    expect(logger.ok).toHaveBeenCalledWith('server', 'Applied 1 migration(s): 001_initial');
  });

  it('logs audit recovery failures and still starts listening', async () => {
    const httpServer = createServerStub();
    const logger = createLogger();

    await startServer({
      httpServer,
      runMigrations: vi.fn().mockResolvedValue({ applied: [], skipped: [] }),
      recoverAudits: vi.fn().mockRejectedValue(new Error('recovery failed')),
      closeDatabase: vi.fn(),
      autoConnectToBrowser: vi.fn(),
      logger,
      host: 'localhost',
      port: 6374,
    });

    expect(logger.warn).toHaveBeenCalledWith('server', 'Could not recover interrupted audits: recovery failed');
    expect(httpServer.listen).toHaveBeenCalledOnce();
  });

  it('closes the database and rejects startup without listening when migrations fail', async () => {
    const migrationError = new Error('migration failed');
    const httpServer = createServerStub();
    const closeDatabase = vi.fn();
    const autoConnectToBrowser = vi.fn();
    const logger = createLogger();

    await expect(startServer({
      httpServer,
      runMigrations: vi.fn().mockRejectedValue(migrationError),
      recoverAudits: vi.fn(),
      closeDatabase,
      autoConnectToBrowser,
      logger,
      host: 'localhost',
      port: 6374,
    })).rejects.toBe(migrationError);

    expect(httpServer.listen).not.toHaveBeenCalled();
    expect(autoConnectToBrowser).not.toHaveBeenCalled();
    expect(closeDatabase).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith('server', 'Startup failed before readiness: migration failed');
  });
});
