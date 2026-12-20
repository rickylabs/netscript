import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/northwind-checks',
  workers: 1,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    actionTimeout: 4500,
    trace: 'retain-on-failure',
  },
});
