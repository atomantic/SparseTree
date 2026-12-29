import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:16373';

export default defineConfig({
  testDir: './tests/browser',
  outputDir: './test-results/tree-browser',
  use: {
    baseURL: origin,
    browserName: 'chromium',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -w client -- --host 127.0.0.1 --port 16373 --strictPort',
    url: origin,
  },
});
