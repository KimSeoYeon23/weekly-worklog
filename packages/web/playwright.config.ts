import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  // Each test starts a cold renderer; first render plus bootstrap re-render takes ~4s under load.
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:4327',
    browserName: 'chromium',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1280, height: 960 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    // Started from the repository root, like `pnpm start`, on a separate test port.
    command: 'node packages/server/src/main.ts',
    cwd: '../..',
    url: 'http://127.0.0.1:4327',
    env: { PORT: '4327' },
    reuseExistingServer: false,
  },
});
