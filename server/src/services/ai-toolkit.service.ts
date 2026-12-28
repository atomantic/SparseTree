import path from 'path';
import { fileURLToPath } from 'url';
import { createAIToolkit, type AIToolkit } from 'portos-ai-toolkit/server';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../../../data/ai');

// Singleton instance of the AI toolkit
let toolkit: AIToolkit | null = null;

export function getAIToolkit(): AIToolkit {
  if (!toolkit) {
    throw new Error('AI Toolkit not initialized. Call initAIToolkit first.');
  }
  return toolkit;
}

const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Cancel and timeout signal only the process the toolkit spawned, which is the
 * shell. `exec` makes the CLI that process; some shells (dash) otherwise stay as
 * its parent and leave it running. A compound command or one that starts with an
 * assignment cannot take `exec`.
 */
const execCommand = (command: string): string =>
  /[;&|()\n]|^\s*\w+=/.test(command) ? command : `exec ${command}`;

/**
 * portos-ai-toolkit (0.8.4 and earlier) spawns command-line providers with
 * `shell: true`, which joins the arguments unquoted, so text from genealogy
 * records in a prompt would run as shell commands. Quote every argument here,
 * on the runner shared by discovery and `POST /api/runs`. `provider.command` is
 * set by the owner and is not quoted. Remove once the toolkit spawns without a shell.
 */
function quoteCliArguments(runner: AIToolkit['services']['runner']): void {
  const createRun = runner.createRun.bind(runner);
  const executeCliRun = runner.executeCliRun.bind(runner);

  // The quoting is POSIX only. Refuse here rather than in executeCliRun, which
  // the toolkit's route does not await: a rejection there would exit the server.
  runner.createRun = async options => {
    const run = await createRun(options);
    if (process.platform === 'win32' && run.provider.type === 'cli') {
      await runner.deleteRun(run.runId);
      throw new Error('Command-line AI providers are not supported on Windows. Select an API provider.');
    }
    return run;
  };

  runner.executeCliRun = (runId, provider, prompt, ...rest) =>
    executeCliRun(runId, {
      ...provider,
      command: provider.command && execCommand(provider.command),
      args: (provider.args ?? []).map(shellQuote),
    }, shellQuote(prompt), ...rest);
}

export function initAIToolkit(io: unknown, dataDir = DATA_DIR): AIToolkit {
  toolkit = createAIToolkit({ dataDir, io });
  quoteCliArguments(toolkit.services.runner);
  return toolkit;
}

export const aiToolkitService = {
  getToolkit: getAIToolkit,
  initToolkit: initAIToolkit,
};
