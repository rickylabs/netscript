// Starts a browser for the checks. PLAYWRIGHT is the folder of `playwright-core` if it is not
// installed next to this file. CHROME is the executable if Playwright has none of its own.
import { createRequire } from 'node:module';
const all = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');

export const kind = process.env.BROWSER ?? 'chromium';
export const launch = (engine = 'chromium') =>
  all[engine].launch({
    executablePath: engine === 'chromium' ? process.env.CHROME : undefined,
    args: engine === 'chromium' ? ['--no-sandbox'] : [],
  });
