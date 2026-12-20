import { defineConfig } from '@playwright/test';
/**
 * The states of the NetScript theme, without a server: `pictures` against reviewed pictures, and
 * `checks` without a picture.
 */
export default defineConfig({
  testDir: './theme-tests',
  outputDir: './test-results/theme',
  globalSetup: './theme-tests/build.ts',
  snapshotPathTemplate: './baselines/netscript/{projectName}/{arg}{ext}',
  workers: 2,
  fullyParallel: true,
  retries: 0,
  timeout: 30_000,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.005, scale: 'device' } },
  reporter: [['list'], ['json', { outputFile: './test-results/theme/results.json' }]],
  use: {
    baseURL: 'http://theme.test',
    browserName: 'chromium',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  projects: (['light', 'dark'] as const).flatMap((colorScheme) => [
    ...[390, 1024, 1440].map((width) => ({
      name: `${colorScheme}-${width}`,
      grepInvert: width === 1024 ? /@zoom/ : /@zoom|@one-width/,
      use: { colorScheme, viewport: { width, height: 900 } },
    })),
    // Browser zoom makes the page narrower and every pixel larger. The browser starts with the scale,
    // because an emulated scale draws straight edges between two pixels.
    ...[125, 150].map((zoom) => ({
      name: `${colorScheme}-zoom-${zoom}`,
      grep: /@zoom/,
      use: {
        colorScheme,
        viewport: null,
        launchOptions: {
          args: [
            `--force-device-scale-factor=${zoom / 100}`,
            `--window-size=${Math.round(1440 * 100 / zoom)},${Math.round(900 * 100 / zoom)}`,
            '--hide-scrollbars',
          ],
        },
      },
    })),
  ]),
});
