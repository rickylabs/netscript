import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type BrowserChecks, browserChecks } from './browser.ts';
import { readPages } from './compare.ts';
import { crawl } from './links.ts';
import { digest, NEXT, ORIGIN, PROVENANCE, type Provenance, route } from './files.ts';

export function verifyIdentity(expected: Provenance, actual: Provenance): void {
  if (actual.commit !== expected.commit) {
    throw new Error('Stale deployment ' + actual.commit + ' expected ' + expected.commit);
  }
  if (
    actual.mount !== NEXT || actual.channel !== 'next' || !actual.routeCount ||
    !isDeepStrictEqual(actual, expected)
  ) {
    throw new Error('Deployment inventory differs from tested ' + expected.filesSha256);
  }
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

export interface VerifyLiveOptions {
  attempts?: number;
  delayMs?: number;
  retryDelayMs?: number;
  /** How often a browser check may run. One try, unless the site is the public one. */
  browserTries?: number;
}

/** The public server sometimes refuses a file for a moment. */
const PUBLIC_BROWSER_TRIES = 3;

export function parseLiveArgs(args: readonly string[]): {
  url: string;
  report: string;
  attempts: number;
  delayMs: number;
} {
  const positional: string[] = [];
  let attempts = 1;
  let delayMs = 15_000;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') continue;
    if (arg === '--attempts') {
      const value = Number(args[++i]);
      if (!Number.isInteger(value) || value < 1) throw new Error('Expected positive --attempts');
      attempts = value;
      continue;
    }
    if (arg === '--delay-ms') {
      const value = Number(args[++i]);
      if (!Number.isInteger(value) || value < 0) {
        throw new Error('Expected non-negative --delay-ms');
      }
      delayMs = value;
      continue;
    }
    positional.push(arg);
  }
  return {
    url: positional[0] ?? ORIGIN + NEXT,
    report: positional[1] ?? '.llm/tmp/docs-parity/parity-report.json',
    attempts,
    delayMs,
  };
}

export async function verifyLive(
  url: string,
  expected: Provenance,
  out: string,
  options: VerifyLiveOptions = {},
): Promise<BrowserChecks> {
  const attempts = options.attempts ?? 1;
  const delayMs = options.delayMs ?? 15_000;
  const retryDelayMs = options.retryDelayMs ?? 1_000;
  await Deno.mkdir(out, { recursive: true });
  const base = new URL(url);
  if (base.pathname !== NEXT || base.search || base.hash) {
    throw new Error('Expected deployed mount ' + NEXT);
  }
  const get = async (file: string) => {
    const target = new URL(file, base);
    if (target.origin !== base.origin || !target.pathname.startsWith(NEXT)) {
      throw new Error('Invalid file ' + file);
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      const response = await fetch(target, {
        headers: { 'cache-control': 'no-cache' },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
      if (response.ok) return response;
      const status = response.status;
      await response.body?.cancel();
      if (RETRYABLE_STATUS.has(status) && attempt < 3) {
        if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
        continue;
      }
      throw new Error(status + ' ' + target);
    }
    throw new Error('Exhausted retries for ' + target);
  };
  let lastProvenanceError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      verifyIdentity(expected, await (await get(PROVENANCE)).json());
      lastProvenanceError = undefined;
      break;
    } catch (error) {
      lastProvenanceError = error;
      const message = String(error);
      const retryable = message.includes('404 ') || message.includes('Stale deployment ');
      if (!retryable || attempt >= attempts) throw error;
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  if (lastProvenanceError) throw lastProvenanceError;
  const root = await Deno.makeTempDir();
  try {
    const files = Object.keys(expected.files);
    const maxFilePasses = attempts > 1 ? Math.min(attempts, 3) : 1;
    for (let pass = 1; pass <= maxFilePasses; pass++) {
      const pending = files.values();
      const worker = async () => {
        for (const file of pending) {
          const html = file.endsWith('.html');
          const response = await get(html ? route(file).slice(1) : file);
          const bytes = await response.bytes();
          if (await digest(bytes) !== expected.files[file]) {
            throw new Error('Changed live file ' + file);
          }
          if (html) {
            const path = join(root, file);
            await Deno.mkdir(dirname(path), { recursive: true });
            await Deno.writeFile(path, bytes);
          }
        }
      };
      const results = await Promise.allSettled(Array.from({ length: 6 }, worker));
      const rejected = results.find((result) => result.status === 'rejected');
      if (!rejected) break;
      const reason = rejected.reason;
      const message = String(reason);
      const skewRetryable = message.includes('404 ') || message.includes('Changed live file ');
      if (!skewRetryable || pass >= maxFilePasses) throw reason;
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
    const previewRedirect = await Deno.readTextFile(join(root, 'preview/index.html')).catch(
      () => '',
    );
    if (!previewRedirect.includes('url=' + NEXT)) {
      throw new Error('Missing preview redirect at ' + NEXT + 'preview/');
    }
    const errors: string[] = [];
    const pages = await readPages(root);
    const links = crawl(pages, [...files, PROVENANCE], NEXT, errors);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(
      'Verified',
      expected.commit,
      files.length,
      'files',
      expected.routeCount,
      'routes',
      links.checked,
      'links',
    );
    const browser = await browserChecks(url, out, options.browserTries);
    // The browser has checked the actual origin. Follow all returned destinations, including
    // lower-ranked results and anchors that the keyboard test did not select.
    const linksFromSearch = browser.study.queries.flatMap((q) =>
      q.urls.map((href) => {
        const result = new URL(href);
        if (result.origin !== base.origin) throw new Error('Search origin changed ' + href);
        return result.pathname + result.search + result.hash;
      })
    );
    crawl(pages, files, NEXT, errors, {
      '/': { ids: [], switches: [], links: linksFromSearch },
    });
    if (errors.length) throw new Error(errors.join('\n'));
    return browser;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

if (import.meta.main) {
  const { url, report, attempts, delayMs } = parseLiveArgs(Deno.args);
  const tested = JSON.parse(await Deno.readTextFile(report));
  if (tested.outcome !== 'PASS' || tested.commit !== tested.provenance.commit) {
    throw new Error('Expected passing parity report');
  }
  const result = await verifyLive(url, tested.provenance, join(dirname(report), 'live'), {
    attempts,
    delayMs,
    browserTries: PUBLIC_BROWSER_TRIES,
  });
  console.log(result.tests.length, 'browser checks passed');
}
