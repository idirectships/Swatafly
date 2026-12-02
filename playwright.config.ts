import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const artifacts = 'e2e-artifacts';

export default defineConfig({
  testDir: './e2e',
  timeout: process.env.CI ? 120_000 : 60_000,
  expect: { timeout: process.env.CI ? 25_000 : 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: `${artifacts}/html-report`, open: 'never' }]],
  outputDir: `${artifacts}/test-results`,
  use: {
    headless: true,
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
    video: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
  },
  webServer: {
    command: 'npx vite preview --host=0.0.0.0 --port=4173 --strictPort',
    port: PORT,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [
    // Desktop fallback — served from localhost (the @pmndrs/xr emulator also
    // injects here when WebXR is unsupported; the fallback suite tolerates that).
    {
      name: 'desktop-fallback',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}` },
      testMatch: /desktop\.spec\.ts/,
    },
    // Virtual WebXR via iwer (Meta Quest 3 emulation injected by @pmndrs/xr).
    {
      name: 'virtual-xr',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}` },
      testMatch: /\/xr\.spec\.ts/,
    },
    // WebXR-unavailable path — 127.0.0.1 hostname skips emulator injection.
    {
      name: 'no-webxr',
      use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${PORT}` },
      testMatch: /noxr\.spec\.ts/,
    },
  ],
});
