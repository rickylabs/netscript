import { defineConfig } from '@playwright/test';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** Two worktrees can run these tests at the same time on two ports. */
const port = Number(process.env.CHARTS_PORT ?? '4191');
const pages = fileURLToPath(new URL(`./test-results/charts-pages-${port}`, import.meta.url));
const selectedBrowser = process.env.CHARTS_BROWSER;
const allProjects = [
  { name: 'chromium', use: { browserName: 'chromium' as const } },
  // Firefox has no emulation of a phone. The rules of axe do not depend on the browser.
  {
    name: 'firefox',
    use: { browserName: 'firefox' as const },
    grepInvert: /axe finds|with a finger/,
  },
  // WebKit needs more time for a page with 400 bars in several charts.
  {
    name: 'webkit',
    use: { browserName: 'webkit' as const },
    grepInvert: /axe finds/,
    timeout: 120_000,
  },
];
const projects = selectedBrowser
  ? allProjects.filter((project) => project.name === selectedBrowser)
  : allProjects;
if (!projects.length) throw new Error(`Unknown CHARTS_BROWSER: ${selectedBrowser}`);

/** The charts of `packages/charts`, with the stylesheet that Vite writes for an app. */
export default defineConfig({
  testDir: './charts-tests',
  outputDir: './test-results/charts',
  workers: 2,
  fullyParallel: true,
  retries: 0,
  timeout: 45_000,
  reporter: [['list'], ['json', { outputFile: './test-results/charts/results.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 760, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  projects,
  webServer: {
    command: `deno run --allow-all tests/browser/build.ts '${pages}' && ` +
      `deno run --allow-read --allow-env --allow-net=127.0.0.1 tests/browser/server.tsx '${pages}' ${port}`,
    cwd: fileURLToPath(new URL('../../packages/charts', import.meta.url)),
    url: `http://127.0.0.1:${port}/page.css`,
    reuseExistingServer: false,
    timeout: 60_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
