/**
 * Build the static documentation into `dist/`.
 *
 * The build runs the content passes, builds the app with Vite and Nitro, starts the built server,
 * requests every page and saves the responses. `dist/` then holds one HTML file for each page
 * and the assets, so any file server can serve it at the base path.
 */
import { gitCommit, PROVENANCE, provenance } from '../../../tools/docs-site/parity/files.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { buildSearch } from './search.ts';
import { dirname, join } from '@std/path';
import { createBuilder } from 'vite';
import { chartAssets } from './chart-assets.ts';
import { benchmarkCharts } from './styles.ts';
import { assembleSite } from './assemble.ts';
import { APP_ROOT } from './app.ts';
import { requestPage, stopProcess } from './built-server.ts';
import {
  assertPageWeight,
  BENCHMARK_LIMITS,
  DATA_LIMIT_KB,
  gzipSize,
  kilobytes,
  LANDING_LIMITS,
  PAGE_LIMITS,
  weighPage,
} from './page-weight.ts';

const OUTPUT_DIR = join(APP_ROOT, '.output');
const DIST_DIR = join(APP_ROOT, 'dist');
const START_LIMIT_MS = 60_000;
const PAGE_LIMIT_MS = 30_000;
const STOP_LIMIT_MS = 5_000;

const started = performance.now();
await using compiled = await assembleSite();
const { site, reference, root, manifest } = compiled;
const url = (path: string) => resolveDocsUrl(site.baseUrl, path);
await (await createBuilder({ root: APP_ROOT })).buildApp();
await Deno.remove(DIST_DIR, { recursive: true }).catch(ignoreMissing);
await copyAssets(join(OUTPUT_DIR, 'public'), DIST_DIR);
// Pagefind owns its entire output directory. Never mix Lume's shards into the captured index.
const files = [
  ...manifest.assets.filter((a) => !a.logicalUrl.startsWith('/pagefind/')).map((a) =>
    a.outputRelativePath
  ),
  ...[manifest.agentFiles.index, manifest.agentFiles.full, ...manifest.agentFiles.twins].map(
    (path) => path.slice(1),
  ),
];
for (const path of files) {
  const dest = join(DIST_DIR, path);
  await Deno.mkdir(dirname(dest), { recursive: true });
  await Deno.copyFile(join(root, path), dest);
}
const keys = [
  ...site.pages.map((p) => p.logicalUrl.slice(1, -1)),
  'docs',
  'explore',
  'benchmarks',
];
if (new Set(keys).size !== keys.length) throw new Error('Duplicate Fresh route');
const withoutSharedCharts = await chartAssets(DIST_DIR, site.baseUrl, benchmarkCharts());
await savePages(keys);
// The words of the hub come from the site that `assembleSite()` has just written.
const { hubMarkdown } = await import('../content/hub.ts');
await Deno.writeTextFile(join(DIST_DIR, 'docs/index.md'), hubMarkdown());
await Deno.mkdir(join(DIST_DIR, 'benchmarks'), { recursive: true });
await Deno.copyFile(
  join(APP_ROOT, 'content/benchmark-edition1.json'),
  join(DIST_DIR, 'benchmarks/edition-1.json'),
);
for (const { from, to, fragment } of manifest.redirects) {
  const target = url(to + (fragment ? '#' + fragment : ''));
  const dir = join(DIST_DIR, from);
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    join(dir, 'index.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>NetScript</title>` +
      `<meta http-equiv="refresh" content="0;url=${target}"><a href="${target}">Continue</a></html>`,
  );
}
const weights: Record<string, Awaited<ReturnType<typeof weighPage>>> = {};
let data = 0;
const heaviest = { scripts: 0, styles: 0, fonts: 0 };
for (const key of keys) {
  const page = join(key, 'index.html');
  const weight = await weighPage(DIST_DIR, page, site.baseUrl);
  assertPageWeight(page, weight);
  weights[page] = weight;
  if (key === 'benchmarks') {
    data = await gzipSize(
      await Deno.readFile(join(APP_ROOT, 'content/benchmark-data.json')),
    );
    if (data > DATA_LIMIT_KB * 1024) throw new Error('Benchmark data exceeds 20 KB with gzip.');
    console.log(
      `Benchmarks (gzip bytes) scripts ${weight.scripts}, styles ${weight.styles}, data ${data}`,
    );
    continue;
  }
  if (page === 'index.html') continue;
  for (const part of ['scripts', 'styles', 'fonts'] as const) {
    heaviest[part] = Math.max(heaviest[part], weight[part]);
  }
}

const payloadReport = Deno.env.get('DOCS_PAYLOAD_REPORT');
if (payloadReport) {
  await Deno.writeTextFile(
    payloadReport,
    JSON.stringify({
      weights,
      heaviest,
      regularLimits: PAGE_LIMITS,
      landing: weights['index.html'],
      landingLimits: LANDING_LIMITS,
      benchmark: weights[join('benchmarks', 'index.html')],
      benchmarkLimits: BENCHMARK_LIMITS,
      data,
      dataLimit: DATA_LIMIT_KB,
      deferredCharts: await gzipSize(await Deno.readFile(join(DIST_DIR, 'docs-ui/charts.css'))),
    }),
  );
}
await buildSearch(manifest, DIST_DIR, reference);
if (site.preview || site.channel === 'next') {
  const commit = Deno.env.get('DOCS_COMMIT') ?? await gitCommit(APP_ROOT).catch(() => undefined);
  if (commit) {
    const receipt = await provenance(
      DIST_DIR,
      commit,
      site.channel,
      new URL(site.baseUrl).pathname,
    );
    await Deno.writeTextFile(join(DIST_DIR, PROVENANCE), JSON.stringify(receipt, null, 2) + '\n');
  }
}
console.log(
  `${keys.length} Fresh captures, ${manifest.redirects.length} redirects, ${files.length} compiler files (including ${manifest.agentFiles.twins.length} twins and both agent indexes). Maximum regular page bytes`,
  heaviest,
);
if (Deno.env.get('DOCS_VERIFY_MANIFEST')) {
  const check = new Deno.Command(Deno.execPath(), {
    cwd: join(APP_ROOT, '../../docs/site'),
    args: [
      'test',
      '--frozen',
      '--allow-read',
      '_plugins/manifest-fixture.ts',
      '--',
      compiled.file,
      DIST_DIR,
      '/web-layer/builders/',
      '/quickstart/',
      '/design-system/components/button/',
      '/tutorials/chat/03-chat-ui/',
      '/web-layer/fresh-ui/',
      '/upgrade/',
    ],
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (!(await check.output()).success) throw new Error('Manifest comparison failed');
}
const html = await measure(DIST_DIR, /\.html$/);
const scripts = await measure(DIST_DIR, /\.js$/);
const styles = await measure(DIST_DIR, /\.css$/);
console.log(
  `Built ${keys.length} HTML files in ${((performance.now() - started) / 1000).toFixed(1)} s.\n` +
    `  HTML ${html}\n  Scripts ${scripts}\n  Styles ${styles}\n` +
    `  The most that one regular page loads: ${kilobytes(heaviest.scripts)} of scripts and ` +
    `${kilobytes(heaviest.styles)} of styles with gzip, ${kilobytes(heaviest.fonts)} of fonts`,
);

/** Request each page with its types from the built server, and write the answers. */
async function savePages(keys: readonly string[]): Promise<void> {
  const origin = `http://127.0.0.1:${freePort()}`;
  const server = new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', '--unstable-no-legacy-abort', './server/index.mjs'],
    cwd: OUTPUT_DIR,
    env: { HOST: '127.0.0.1', PORT: new URL(origin).port },
    stdin: 'null',
  }).spawn();
  const stopped = server.status.then(({ code }) => {
    throw new Error(
      `The built server stopped with code ${code}. Correct the error that it printed above, ` +
        'and run "deno task build" again.',
    );
  });
  try {
    await Promise.race([waitForServer(origin), stopped]);
    const save = async (address: string, path: string) => {
      const body = await requestPage(origin + address, PAGE_LIMIT_MS);
      const file = join(DIST_DIR, path);
      await Deno.mkdir(dirname(file), { recursive: true });
      const html = path === join('create', 'index.html') ? withoutDocsScript(body) : body;
      await Deno.writeTextFile(file, withoutSharedCharts(html));
    };
    for (const key of keys) await save(url('/' + (key ? key + '/' : '')), join(key, 'index.html'));
  } finally {
    stopped.catch(() => {});
    await stopProcess(server, STOP_LIMIT_MS);
  }
}

/** The theme builder has its own script for the scheme and the keyboard, so it takes none of the docs. */
function withoutDocsScript(html: string): string {
  const page = html.replace(/<script type="module" src="[^"]*entry\.client[^"]*"><\/script>/, '');
  if (page === html) throw new Error('The theme builder has no script of the docs to leave out');
  return page;
}

function freePort(): number {
  const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
  const { port } = listener.addr;
  listener.close();
  return port;
}

async function waitForServer(origin: string): Promise<void> {
  const limit = AbortSignal.timeout(START_LIMIT_MS);
  while (!limit.aborted) {
    try {
      await (await fetch(origin + url('/'), { signal: limit })).body?.cancel();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(
    `The built server did not answer at ${origin} within ${START_LIMIT_MS / 1000} s. Read its ` +
      'output above, and run "deno task build" again.',
  );
}

/** Copy the public files of the server without the manifest of Vite. */
async function copyAssets(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.name.startsWith('.')) continue;
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    await (entry.isDirectory ? copyAssets(source, target) : Deno.copyFile(source, target));
  }
}

async function measure(directory: string, name: RegExp): Promise<string> {
  let [bytes, compressed] = [0, 0];
  for (const path of await listFiles(directory)) {
    if (!name.test(path)) continue;
    const content = await Deno.readFile(path);
    bytes += content.length;
    compressed += await gzipSize(content);
  }
  return `${kilobytes(bytes)}, ${kilobytes(compressed)} with gzip`;
}

async function listFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(directory)) {
    const path = join(directory, entry.name);
    if (entry.isDirectory) files.push(...await listFiles(path));
    else files.push(path);
  }
  return files;
}

function ignoreMissing(error: unknown): void {
  if (!(error instanceof Deno.errors.NotFound)) throw error;
}
