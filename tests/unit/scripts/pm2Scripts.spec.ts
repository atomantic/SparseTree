/**
 * Unit tests for the PM2 wiring in package.json (npm start) and scripts/dev-start.js.
 *
 * Each test builds a throwaway fixture directory with a stub `node_modules/pm2`
 * that appends its arguments to a log file, so the real PM2 daemon is never touched.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '..', '..', '..');
const PM2_STUB = `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(process.env.PM2_LOG, args.join(' ') + '\\n');
process.exit(args[0] === 'delete' && process.env.PM2_FAIL_DELETE ? 1 : 0);
`;

let fixture: string;
let pm2Log: string;

function pm2Calls(): string[] {
  return existsSync(pm2Log) ? readFileSync(pm2Log, 'utf8').trim().split('\n').filter(Boolean) : [];
}

function writePackageJson(buildScript: string) {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  pkg.scripts.build = buildScript;
  writeFileSync(join(fixture, 'package.json'), JSON.stringify(pkg, null, 2));
}

function installPm2Stub() {
  mkdirSync(join(fixture, 'node_modules', 'pm2', 'bin'), { recursive: true });
  writeFileSync(join(fixture, 'node_modules', 'pm2', 'package.json'), JSON.stringify({ name: 'pm2', main: 'index.js' }));
  writeFileSync(join(fixture, 'node_modules', 'pm2', 'bin', 'pm2'), PM2_STUB);
}

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'sparsetree-pm2-'));
  pm2Log = join(fixture, 'pm2.log');
  installPm2Stub();
});

afterEach(() => {
  rmSync(fixture, { recursive: true, force: true });
});

describe('npm start', () => {
  const runStart = (env: Record<string, string> = {}) =>
    spawnSync('npm', ['start', '--silent'], {
      cwd: fixture,
      encoding: 'utf8',
      env: { ...process.env, PM2_LOG: pm2Log, ...env },
    });

  it('exits non-zero and never calls pm2 start when the build fails', () => {
    writePackageJson('exit 1');
    const result = runStart();
    expect(result.status).not.toBe(0);
    expect(pm2Calls().some(call => call.startsWith('start'))).toBe(false);
  });

  it('still starts when pm2 delete fails (nothing registered yet)', () => {
    writePackageJson('exit 0');
    const result = runStart({ PM2_FAIL_DELETE: '1' });
    expect(result.status).toBe(0);
    expect(pm2Calls()).toEqual([
      'delete ecosystem.config.cjs --silent',
      'start ecosystem.config.cjs',
    ]);
  });
});

describe('scripts/dev-start.js', () => {
  it('resolves the ecosystem file from its own location and filters logs to SparseTree apps', async () => {
    mkdirSync(join(fixture, 'scripts'));
    copyFileSync(join(REPO, 'scripts', 'dev-start.js'), join(fixture, 'scripts', 'dev-start.js'));
    copyFileSync(join(REPO, 'ecosystem.config.cjs'), join(fixture, 'ecosystem.config.cjs'));

    // Run from an unrelated working directory to prove the path is not cwd-relative.
    const result = spawnSync(process.execPath, [join(fixture, 'scripts', 'dev-start.js')], {
      cwd: tmpdir(),
      encoding: 'utf8',
      env: { ...process.env, PM2_LOG: pm2Log },
    });
    expect(result.status).toBe(0);

    // The logs spawn is detached from dev-start, so wait for its line to appear.
    const deadline = Date.now() + 5000;
    while (!pm2Calls().some(call => call.startsWith('logs')) && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 50));
    }

    const calls = pm2Calls();
    const ecosystem = join(realpathSync(fixture), 'ecosystem.config.cjs');
    expect(calls).toContain(`start ${ecosystem}`);
    expect(calls).toContain('logs /^(sparsetree-server|sparsetree-ui|sparsetree-browser)$/');
  });
});
