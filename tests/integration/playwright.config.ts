import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 10 * 60 * 1000,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report/integration' }]],
  outputDir: '../../test-results/integration',
  projects: [
    { name: 'record', testMatch: /recorder\.spec\.ts/ },
    { name: 'replay', testMatch: /replay\.spec\.ts/, dependencies: ['record'] },
    { name: 'v2', testMatch: /v2\.spec\.ts/ }
  ]
});
