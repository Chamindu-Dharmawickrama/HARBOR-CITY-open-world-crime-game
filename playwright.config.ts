import { defineConfig, devices } from '@playwright/test';

const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: './e2e',
  // A test takes 20–120 s. The rest is room for a busy machine: a GitHub runner can work at a fraction
  // of its speed for minutes. What a wait may take is limited in simulated time (e2e/helpers.ts).
  timeout: 360_000,
  expect: { timeout: 20_000 },
  // Every test boots its own page, so tests are independent: with one worker they still run in
  // file order, and CI shards (`--shard=i/n`) split by test rather than by whole file.
  fullyParallel: true,
  workers: 1,
  retries: isCI ? 1 : 0,
  // On CI a shard must finish with a report before the job's step limit (30 min); a broken build
  // stops after a handful of failures instead of retrying every test.
  globalTimeout: isCI ? 25 * 60_000 : 0,
  maxFailures: isCI ? 10 : 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    // Failed and flaky tests as annotations on the run's page, readable without opening the log.
    ...(isCI ? [['github'] as const] : []),
  ],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 960, height: 540 },
        launchOptions: {
          // Software WebGL so smoke tests run identically on any machine/CI runner.
          args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !isCI,
    timeout: 60_000,
  },
});
