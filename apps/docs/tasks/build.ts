/**
 * Build the static documentation into `dist/`.
 *
 * The build runs the content passes, builds the app with Vite and Nitro, starts the built server,
 * requests every page and saves the responses. `dist/` then holds one HTML file for each page
 * and the assets, so any file server can serve it at the base path.
 */
import { pageSheets } from './benchmark-styles.ts';
import { writePreviews } from './fresh-ui.ts';
import { REPO_ROOT } from './options.ts';
import { buildSearch } from './search.ts';
import { dirname, join } from '@std/path';
import { createBuilder } from 'vite';
import {
  aliases,
  GENERATED_KEYS,
  linkTarget,
  pageAddress,
  typesAddress,
} from '../content/links.ts';
import { writeAgentFiles } from './agent-files.ts';
import { assembleSite } from './assemble.ts';
import { APP_ROOT, writeSite } from './app.ts';
import { requestPage, stopProcess } from './built-server.ts';
import { assertPageWeight, gzipSize, kilobytes, weighPage } from './page-weight.ts';

const OUTPUT_DIR = join(APP_ROOT, '.output');
const DIST_DIR = join(
  APP_ROOT,
  Deno.env.get('DOCS_SITE_MANIFEST') ? '.generated/manifest-preview' : 'dist',
);
const START_LIMIT_MS = 60_000;
const PAGE_LIMIT_MS = 30_000;
const STOP_LIMIT_MS = 5_000;

const started = performance.now();
const { site, reference, catalog, generated, compiled } = await assembleSite();
await (await createBuilder({ root: APP_ROOT })).buildApp();

await Deno.remove(DIST_DIR, { recursive: true }).catch(ignoreMissing);
await copyAssets(join(OUTPUT_DIR, 'public'), DIST_DIR);
const keys = site.pages.map((page) => page.key);
const companions = new Set(compiled?.manifest.pages.map((p) => p.logicalUrl.slice(1, -1)));
if (compiled) {
  for (const key of companions) {
    if (keys.includes(key)) continue;
    const path = join(key, 'index.html');
    await Deno.mkdir(join(DIST_DIR, key), { recursive: true });
    await Deno.copyFile(join(compiled.root, path), join(DIST_DIR, path));
  }
}
for (const key of GENERATED_KEYS) {
  if (!keys.includes(key) && !companions.has(key)) {
    throw new Error('Missing generated destination: ' + key);
  }
}
const stylePage = await pageSheets(DIST_DIR, new URL(site.baseUrl).pathname, Boolean(compiled));
await savePages(keys);
for (const [from, to] of aliases) {
  if (keys.includes(from)) throw new Error('Alias shadows a page: ' + from);
  const address = pageAddress(site.baseUrl, to);
  const hash = linkTarget(from, '', '').suffix;
  const target = address + hash;
  if (!keys.includes(to)) throw new Error('Missing target: ' + target);
  await Deno.mkdir(join(DIST_DIR, from), { recursive: true });
  await Deno.writeTextFile(
    join(DIST_DIR, from, 'index.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>NetScript</title>` +
      `<script>location.replace(${JSON.stringify(address)}+location.search+(location.hash||${
        JSON.stringify(hash)
      }))</script>` +
      `<meta http-equiv="refresh" content="0;url=${target}"><a href="${target}">Continue</a></html>`,
  );
}
await writePreviews(catalog, site, DIST_DIR);
await copyAssets(join(REPO_ROOT, 'docs/site/assets/fonts'), join(DIST_DIR, 'assets/fonts'));

const heaviest = { scripts: 0, styles: 0, fonts: 0 };
for (const key of keys) {
  const page = join(key, 'index.html');
  const weight = await weighPage(DIST_DIR, page, site.baseUrl);
  assertPageWeight(page, weight);
  if (key === 'benchmarks') {
    const data = await gzipSize(
      await Deno.readFile(join(REPO_ROOT, 'docs/site/_plan/samples/benchmark-page/data.json')),
    );
    if (data > 20 * 1024) throw new Error('Benchmark data exceeds 20 KB with gzip.');
    console.log(
      `Benchmarks (gzip bytes) scripts ${weight.scripts}, styles ${weight.styles}, data ${data}`,
    );
    continue;
  }
  for (const part of ['scripts', 'styles', 'fonts'] as const) {
    heaviest[part] = Math.max(heaviest[part], weight[part]);
  }
}

const agentFiles = await writeAgentFiles(site, DIST_DIR, reference, generated);

// Keep the ordinary capture, payload and Markdown gates above intact. The opt-in proof
// supplies companion destinations from the same preview compile until the full route switch.
if (compiled) {
  const { root, slice, manifest } = compiled;
  const paths = [
    ...manifest.assets.filter((a) => !a.logicalUrl.startsWith('/pagefind/')).map((a) =>
      a.outputRelativePath
    ),
    ...[manifest.agentFiles.index, manifest.agentFiles.full, ...manifest.agentFiles.twins].map(
      (p) => p.slice(1),
    ),
  ];
  for (const path of paths) {
    const dest = join(DIST_DIR, path);
    await Deno.mkdir(dirname(dest), { recursive: true });
    await Deno.copyFile(join(root, path), dest);
  }
  const preview = await writeSite({ ...site, manifest: slice });
  const sliceKeys = slice.pages.map((p) => p.logicalUrl.slice(1, -1));
  await savePages(sliceKeys, true);
  for (const key of sliceKeys) {
    const path = join(key, 'index.html');
    const weight = await weighPage(DIST_DIR, path, site.baseUrl);
    console.log('Manifest capture', key || '/', weight);
    assertPageWeight(path, weight);
  }
  await buildSearch(preview, DIST_DIR, manifest);
} else {
  await buildSearch(site, DIST_DIR);
}

const html = await measure(DIST_DIR, /\.html$/);
const scripts = await measure(DIST_DIR, /\.js$/);
const styles = await measure(DIST_DIR, /\.css$/);
console.log(
  `Built ${keys.length} HTML files in ${((performance.now() - started) / 1000).toFixed(1)} s.\n` +
    `  HTML ${html}\n  Scripts ${scripts}\n  Styles ${styles}\n` +
    `  The most that one regular page loads: ${kilobytes(heaviest.scripts)} of scripts and ` +
    `${kilobytes(heaviest.styles)} of styles with gzip, ${
      kilobytes(heaviest.fonts)
    } of fonts\n${agentFiles}`,
);

/** Request each page with its types from the built server, and write the answers. */
async function savePages(keys: readonly string[], slice = false): Promise<void> {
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
      await Deno.writeTextFile(
        file,
        path.endsWith('.html') ? stylePage(body, path, slice) : body,
      );
    };
    for (const key of keys) await save(pageAddress(site.baseUrl, key), join(key, 'index.html'));
    if (slice) return;
    for (const { key, types } of site.pages) {
      const address = typesAddress(site.baseUrl, key);
      if (types) await save(address, address.slice(pageAddress(site.baseUrl, '').length));
    }
  } finally {
    stopped.catch(() => {});
    await stopProcess(server, STOP_LIMIT_MS);
  }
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
      await (await fetch(origin + pageAddress(site.baseUrl, ''), { signal: limit })).body?.cancel();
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
