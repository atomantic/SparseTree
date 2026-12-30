import { EventEmitter } from 'events';
import type * as ChildProcessModule from 'child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('child_process', () => ({ spawn }));

function fakeChild(pid: number | undefined) {
  return Object.assign(new EventEmitter(), { pid, stdout: new EventEmitter(), stderr: new EventEmitter() });
}

const errno = (code: string) => Object.assign(new Error(code), { code });

async function loadService() {
  const { testRunnerService } = await import('../../../server/src/services/test-runner.service');
  return testRunnerService;
}

beforeEach(() => {
  vi.resetModules();
  spawn.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.skipIf(process.platform === 'win32')('testRunnerService', () => {
  let groupAlive: boolean;
  let kill: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    groupAlive = true;
    kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      if (!groupAlive) throw errno('ESRCH');
      return true;
    });
  });

  it.each([
    ['unit', 'test:unit'],
    ['code-coverage', 'test:coverage'],
  ] as const)('runs %s as npm run %s in its own group without a shell', async (type, script) => {
    spawn.mockReturnValue(fakeChild(4242));
    const service = await loadService();

    void service.runTests(type);

    expect(spawn).toHaveBeenCalledWith('npm', ['run', script], expect.objectContaining({
      shell: false,
      detached: true,
    }));
  });

  it('signals the process group and stops polling once it is gone', async () => {
    spawn.mockReturnValue(fakeChild(4242));
    const service = await loadService();
    void service.runTests('unit');

    expect(service.stopTests()).toBe(true);
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM');
    expect(service.getStatus()?.status).toBe('stopped');

    groupAlive = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(kill).not.toHaveBeenCalledWith(-4242, 'SIGKILL');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('SIGKILLs a surviving group, even after the leader closed, before shutdown settles', async () => {
    const child = fakeChild(4242);
    spawn.mockReturnValue(child);
    const service = await loadService();
    void service.runTests('unit');
    service.stopTests();
    child.emit('close', null);

    const settled = vi.fn();
    void service.shutdown().then(settled);
    await vi.advanceTimersByTimeAsync(1000);
    expect(kill).not.toHaveBeenCalledWith(-4242, 'SIGKILL');
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL');
    expect(settled).toHaveBeenCalled();
    await expect(service.runTests('unit')).rejects.toThrow('shutting down');
  });

  it('ignores ESRCH but not other kill errors', async () => {
    spawn.mockReturnValue(fakeChild(4242));
    const service = await loadService();

    void service.runTests('unit');
    groupAlive = false;
    expect(service.stopTests()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    void service.runTests('unit');
    kill.mockImplementation(() => { throw errno('EINVAL'); });
    expect(() => service.stopTests()).toThrow('EINVAL');
  });

  it('does not signal anything when the spawn produced no pid', async () => {
    spawn.mockReturnValue(fakeChild(undefined));
    const service = await loadService();
    void service.runTests('unit');

    expect(service.stopTests()).toBe(true);
    expect(kill).not.toHaveBeenCalled();
  });

  it('keeps a stopped run\'s late events away from the run that replaced it', async () => {
    const first = fakeChild(1111);
    const second = fakeChild(2222);
    spawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const service = await loadService();

    const firstRun = service.runTests('unit');
    service.stopTests();
    void service.runTests('code-coverage');
    first.emit('error', new Error('late'));
    first.emit('close', 0);

    await expect(firstRun).resolves.toMatchObject({ type: 'unit', status: 'stopped' });
    expect(service.getStatus()).toMatchObject({ type: 'code-coverage', status: 'running' });
    expect(service.stopTests()).toBe(true);
    expect(kill).toHaveBeenCalledWith(-2222, 'SIGTERM');
  });
});

describe.skipIf(process.platform === 'win32')('testRunnerService process group', () => {
  it('kills a grandchild that ignores SIGTERM', async () => {
    const real = await vi.importActual<typeof ChildProcessModule>('child_process');
    // Both processes expire on their own so a failure cannot leave them behind
    const grandchild = "process.on('SIGTERM', () => {}); console.log('pid=' + process.pid); setTimeout(() => {}, 10000);";
    const leader = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' }); setTimeout(() => {}, 10000);`;
    let leaderPid: number | undefined;
    spawn.mockImplementation((_command, _args, options) => {
      const child = real.spawn(process.execPath, ['-e', leader], options);
      leaderPid = child.pid;
      return child;
    });
    const service = await loadService();
    let output = '';
    service.addClient({ writeHead: () => {}, write: (chunk: string) => { output += chunk; } } as never);

    try {
      const run = service.runTests('unit');
      const grandchildPid = await vi.waitFor(() => {
        const match = output.match(/pid=(\d+)/);
        expect(match).not.toBeNull();
        return Number(match![1]);
      }, { timeout: 4000 });

      await service.shutdown();
      await run;

      await vi.waitFor(() => expect(() => process.kill(grandchildPid, 0)).toThrow('ESRCH'));
    } finally {
      if (leaderPid) {
        try { process.kill(-leaderPid, 'SIGKILL'); } catch { /* already gone */ }
      }
    }
  }, 10000);
});
