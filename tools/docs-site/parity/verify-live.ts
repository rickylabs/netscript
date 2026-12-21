import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type BrowserChecks, browserChecks } from './browser.ts';
import { readPages } from './compare.ts';
import { crawl } from './links.ts';
import { digest, ORIGIN, PREVIEW, PROVENANCE, type Provenance, route } from './files.ts';

export function verifyIdentity(expected: Provenance, actual: Provenance): void {
  if (actual.commit !== expected.commit) {
    throw new Error('Stale preview ' + actual.commit + ' expected ' + expected.commit);
  }
  if (
    actual.mount !== PREVIEW || actual.channel !== 'next' || !actual.routeCount ||
    !isDeepStrictEqual(actual, expected)
  ) {
    throw new Error('Preview inventory differs from tested ' + expected.filesSha256);
  }
}

export async function verifyLive(
  url: string,
  expected: Provenance,
  out: string,
): Promise<BrowserChecks> {
  await Deno.mkdir(out, { recursive: true });
  const base = new URL(url);
  if (base.pathname !== PREVIEW || base.search || base.hash) {
    throw new Error('Expected deployed mount ' + PREVIEW);
  }
  const get = async (file: string) => {
    const target = new URL(file, base);
    if (target.origin !== base.origin || !target.pathname.startsWith(PREVIEW)) {
      throw new Error('Invalid file ' + file);
    }
    const response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(response.status + ' ' + target);
    }
    return response;
  };
  verifyIdentity(expected, await (await get(PROVENANCE)).json());
  const root = await Deno.makeTempDir();
  try {
    const files = Object.keys(expected.files);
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
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    const errors: string[] = [];
    const pages = await readPages(root);
    const links = crawl(pages, [...files, PROVENANCE], PREVIEW, errors);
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
    const browser = await browserChecks(url, out);
    // The browser has checked the actual origin. Follow all returned destinations, including
    // lower-ranked results and anchors that the keyboard test did not select.
    const linksFromSearch = browser.study.queries.flatMap((q) =>
      q.urls.map((href) => {
        const result = new URL(href);
        if (result.origin !== base.origin) throw new Error('Search origin changed ' + href);
        return result.pathname + result.search + result.hash;
      })
    );
    crawl(pages, files, PREVIEW, errors, {
      '/': { ids: [], switches: [], links: linksFromSearch },
    });
    if (errors.length) throw new Error(errors.join('\n'));
    return browser;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

if (import.meta.main) {
  const [url = ORIGIN + PREVIEW, report = '.llm/tmp/docs-parity/parity-report.json'] = Deno.args;
  const tested = JSON.parse(await Deno.readTextFile(report));
  if (tested.outcome !== 'PASS' || tested.commit !== tested.provenance.commit) {
    throw new Error('Expected passing parity report');
  }
  const result = await verifyLive(url, tested.provenance, join(dirname(report), 'live'));
  console.log(result.tests.length, 'browser checks passed');
}
