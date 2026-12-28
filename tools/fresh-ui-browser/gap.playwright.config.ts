import { defineConfig } from '@playwright/test';
import process from 'node:process';
import { SOURCE_STYLE_HEADER } from '../../packages/fresh-ui/tests/contracts/styles.ts';
import { registeredBrowserStyles } from './gap-style-adapters.ts';

/** Parallel worktrees may assign a separate fixture port without sharing servers. */
const fixturePort = Number(process.env.FRESH_UI_GAP_PORT ?? '4187');
if (!Number.isInteger(fixturePort) || fixturePort < 1 || fixturePort > 65535) {
  throw new Error('FRESH_UI_GAP_PORT must be an integer from 1 through 65535.');
}

/** Isolated local fixture evidence; the existing gallery/axe baseline is unchanged. */
export default defineConfig({
  testDir: './gap-tests',
  outputDir: './test-results/gaps',
  workers: 1,
  retries: 0,
  timeout: 30000,
  reporter: [['list'], ['json', { outputFile: './test-results/gaps/results.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${fixturePort}`,
    browserName: 'chromium',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  // Every registered source style runs every project; its header selects real sources and CSS.
  // Native tab/window actions use the full Chromium headless implementation.
  projects: registeredBrowserStyles().flatMap(({ id }) => {
    const extraHTTPHeaders = { [SOURCE_STYLE_HEADER]: id };
    return [
      ...['light', 'dark'].flatMap((colorScheme) =>
        [390, 1280].map((width) => ({
          name: `${colorScheme}-${width}/${id}`,
          grepInvert: /@touch/,
          use: {
            channel: 'chromium',
            colorScheme: colorScheme as 'light' | 'dark',
            viewport: { width, height: 900 },
            extraHTTPHeaders,
          },
        }))
      ),
      {
        name: `touch-light-390/${id}`,
        testMatch: [
          '**/overlays.spec.ts',
          '**/display-motion.spec.ts',
          '**/resizable.spec.ts',
          '**/shop.spec.ts',
          '**/link-preview.spec.ts',
          '**/nested-menus.spec.ts',
        ],
        grep: /@touch/,
        use: {
          channel: 'chromium',
          hasTouch: true,
          colorScheme: 'light' as const,
          viewport: { width: 390, height: 900 },
          extraHTTPHeaders,
        },
      },
    ];
  }),
  webServer: {
    command:
      `deno run --allow-read --allow-write=test-results --allow-run gap-build.ts && deno run --allow-read --allow-net=127.0.0.1 gap-server.ts ${fixturePort}`,
    url: `http://127.0.0.1:${fixturePort}`,
    reuseExistingServer: false,
    timeout: 30000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
