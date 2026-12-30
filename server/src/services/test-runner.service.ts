import { spawn, type ChildProcess } from 'child_process';
import type { Response } from '../lib/http.ts';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSseManager } from '../utils/createSseManager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../../..');
/** Where vitest.config.ts and the dashboard script write the coverage report. */
export const COVERAGE_DIR = path.join(PROJECT_ROOT, 'coverage');

type TestType = 'unit' | 'code-coverage';

interface TestRun {
  id: string;
  type: TestType;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  startTime: Date;
  endTime?: Date;
  exitCode?: number;
}

/** How long a stopped process group gets to exit before it is SIGKILLed. */
const KILL_GRACE_MS = 2000;
const KILL_POLL_MS = 100;

const sse = createSseManager('test-runner');

// Current test run state
let currentRun: TestRun | null = null;
let currentProcess: ChildProcess | null = null;
let shuttingDown = false;
const terminations = new Set<Promise<void>>();

function broadcast(event: string, data: object) {
  sse.broadcast(event, { data });
}

function getTestCommand(type: TestType): { command: string; args: string[] } {
  switch (type) {
    case 'unit':
      return { command: 'npm', args: ['run', 'test:unit'] };
    case 'code-coverage':
      return { command: 'npm', args: ['run', 'test:coverage'] };
    default:
      throw new Error(`Unknown test type: ${type}`);
  }
}

/** Signal a POSIX process group (0 only probes). Returns false once the group is gone. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ESRCH') return false;
    // macOS answers EPERM while the group holds only not-yet-reaped processes
    if (code === 'EPERM') return true;
    throw error;
  }
}

/** Stop a test run's whole process tree; settles once it has exited or been killed. */
function terminateTree(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
        .on('close', () => resolve())
        .on('error', () => resolve());
    });
  }

  if (!signalGroup(pid, 'SIGTERM')) return Promise.resolve();

  return new Promise((resolve) => {
    const deadline = Date.now() + KILL_GRACE_MS;
    // The leader can exit before its children, so poll the group itself
    const poll = setInterval(() => {
      if (signalGroup(pid, 0)) {
        if (Date.now() < deadline) return;
        signalGroup(pid, 'SIGKILL');
      }
      clearInterval(poll);
      resolve();
    }, KILL_POLL_MS);
    poll.unref();
  });
}

export const testRunnerService = {
  addClient(response: Response): string {
    const id = sse.addClient(response);

    // Send current status immediately
    if (currentRun) {
      response.write(`event: status\ndata: ${JSON.stringify({ data: currentRun })}\n\n`);
    }

    return id;
  },

  removeClient: sse.removeClient,

  getStatus(): TestRun | null {
    return currentRun;
  },

  async runTests(type: TestType): Promise<TestRun> {
    if (shuttingDown) {
      throw new Error('The server is shutting down');
    }
    if (currentRun?.status === 'running') {
      throw new Error('A test run is already in progress');
    }

    const run: TestRun = {
      id: `test-${type}-${Date.now()}`,
      type,
      status: 'running',
      startTime: new Date(),
    };
    currentRun = run;

    broadcast('started', run);

    const { command, args } = getTestCommand(type);

    return new Promise((resolve) => {
      const child = spawn(command, args, {
        cwd: PROJECT_ROOT,
        // Node only runs npm.cmd through a shell; the arguments are fixed constants
        shell: process.platform === 'win32',
        // Lead a process group so stopping reaches npm, vitest and its workers
        detached: process.platform !== 'win32',
        env: {
          ...process.env,
          FORCE_COLOR: '1', // Enable colored output
        },
      });
      currentProcess = child;

      const forwardOutput = (data: Buffer) => {
        if (currentRun !== run) return;
        for (const line of data.toString().split('\n')) {
          if (line.trim()) {
            broadcast('output', { line });
          }
        }
      };
      child.stdout?.on('data', forwardOutput);
      child.stderr?.on('data', forwardOutput);

      // A late event from a stopped run must not touch the run that replaced it
      const finish = (exitCode?: number, error?: Error) => {
        if (currentProcess === child) currentProcess = null;
        if (run.status === 'running') {
          run.status = exitCode === 0 ? 'completed' : 'failed';
          run.endTime = new Date();
          run.exitCode = exitCode;
          if (error) broadcast('error', { message: error.message });
          broadcast('completed', run);
        }
        resolve(run);
      };
      child.on('close', (code) => finish(code ?? undefined));
      child.on('error', (err) => finish(undefined, err));
    });
  },

  stopTests(): boolean {
    if (!currentProcess || !currentRun) {
      return false;
    }

    // No pid means the spawn failed and there is nothing to signal
    if (currentProcess.pid) {
      const termination = terminateTree(currentProcess.pid);
      terminations.add(termination);
      void termination.then(() => terminations.delete(termination));
    }

    currentRun.status = 'stopped';
    currentRun.endTime = new Date();
    broadcast('stopped', currentRun);

    currentProcess = null;
    return true;
  },

  /** Refuse new runs, stop the active one, and wait for every stopped tree to die. */
  async shutdown(): Promise<void> {
    shuttingDown = true;
    this.stopTests();
    await Promise.all(terminations);
  },

  getReportStatus(): { codeCoverage: boolean } {
    return {
      codeCoverage: fs.existsSync(path.join(COVERAGE_DIR, 'index.html')),
    };
  },
};
