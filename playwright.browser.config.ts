import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:16373';

// Playwright merges process.env under webServer.env, so an override that omits
// the key does not remove it. Delete it so the dev server sees no bearer token
// and the readiness probe and page loads are not rejected with 401.
delete process.env.SPARSETREE_API_TOKEN;

export default defineConfig({
  testDir: './tests/browser',
  outputDir: './test-results/tree-browser',
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: origin,
    browserName: 'chromium',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -w client -- --host 127.0.0.1 --port 16373 --strictPort',
    url: origin,
    env: { VITE_HOST: '127.0.0.1' },
  },
});
