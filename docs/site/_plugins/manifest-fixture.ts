import { deepStrictEqual, ok, throws } from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { DOMParser } from 'lume/deps/dom.ts';
import type { DocsSiteManifest, ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { localReferences, validateManifest } from '../../../tools/docs-site/manifest/validate.ts';

const [file, dist, ...routes] = Deno.args;
const manifest: DocsSiteManifest = JSON.parse(await Deno.readTextFile(file));
const root = join(dirname(file), manifest.outputDirectory);
const { baseUrl, pages, navigation, redirects } = manifest;
const article = pages.find((p) => p.logicalUrl === '/quickstart/')!;
const dead = { label: 'Missing', href: '/no-such-page/' };
const invalid = (patch: Partial<ManifestPage>) =>
  validateManifest({
    ...manifest,
    pages: pages.map((p) => p === article ? { ...p, ...patch } : p),
  });

Deno.test('every public source, generator and live catalog item has an output', async () => {
  const sources = new Set([...pages, ...manifest.assets].map((p) => p.sourcePath));
  async function visit(dir: string) {
    for await (const item of Deno.readDir(dir)) {
      if (/^[_.]/.test(item.name) || item.name === 'assets') continue;
      const path = join(dir, item.name);
      if (item.isDirectory) await visit(path);
      else if (/\.(md|vto|page\.ts)$/.test(item.name)) {
        ok(sources.has('docs/site/' + path.replaceAll('\\', '/')), path);
      }
    }
  }
  await visit('.');
  const catalog = JSON.parse(await Deno.readTextFile('../../.llm/tmp/fresh-ui-docs/catalog.json'));
  const components = pages.filter((p) =>
    /^\/design-system\/components\/[^/]+\/$/.test(p.logicalUrl)
  );
  deepStrictEqual(
    components.map((p) => p.logicalUrl).sort(),
    catalog.components.map(({ name }: { name: string }) =>
      '/design-system/components/' + name + '/'
    ).sort(),
  );
  const { index, full, twins } = manifest.agentFiles;
  for (const path of [index, full, ...twins]) {
    deepStrictEqual(
      await Deno.readFile(join(dist, path)),
      await Deno.readFile(join(root, path)),
      path,
    );
  }
});

Deno.test('the full manifest rejects duplicates, missing outputs, dangling edges and mount escapes', () => {
  validateManifest(manifest);
  throws(() => validateManifest({ ...manifest, pages: [...pages, article] }), /Duplicate/);
  throws(() => invalid({ articleHtml: ' ' }), /Missing article/);
  throws(() => invalid({ markdownTwin: undefined }), /Missing Markdown/);
  throws(
    () =>
      invalid({
        markdownTwin: {
          ...article.markdownTwin!,
          content: '[bad](' + new URL('../', baseUrl) + ')',
        },
      }),
    /escapes/,
  );
  for (const patch of [{ prev: dead }, { next: dead }, { breadcrumbs: [dead] }]) {
    throws(() => invalid(patch), /Dangling/);
  }
  const first = navigation.navLanes[0];
  throws(
    () =>
      validateManifest({
        ...manifest,
        redirects: [{ ...redirects[0], fragment: 'no-such-anchor' }],
      }),
    /Dangling fragment/,
  );
  throws(
    () =>
      validateManifest({
        ...manifest,
        navigation: { navLanes: [{ ...first, children: [{ ...dead, order: 0, children: [] }] }] },
      }),
    /Dangling/,
  );
  for (const to of [dead.href, '/netscript/next/web-layer/builders/']) {
    throws(
      () => validateManifest({ ...manifest, redirects: [{ ...redirects[0], to }] }),
      /Dangling|escapes/,
    );
  }
  for (
    const html of [
      '<a href="/netscript/next/web-layer/builders/">Bad</a>',
      "<img src='https://rickylabs.github.io/netscript/next/design-system/token-contract/'>",
      '<iframe data-preview-url="/netscript/next/"></iframe>',
    ]
  ) {
    throws(() => invalid({ articleHtml: html }), /escapes/);
  }
  throws(
    () => invalid({ articleHtml: '<img src="' + new URL('assets/absent.png', baseUrl) + '">' }),
    /Missing output/,
  );
});

function parse(html: string) {
  return new DOMParser().parseFromString(html, 'text/html');
}

async function checkTargets(html: string, route: string, visited = new Set<string>()) {
  if (visited.has(route)) return;
  visited.add(route);
  for (const path of localReferences(html, baseUrl, route)) {
    const name = join(dist, path, path.endsWith('/') ? 'index.html' : '');
    ok((await Deno.stat(name)).isFile, name);
    if (path.startsWith('/assets/') && path.endsWith('/')) {
      await checkTargets(await Deno.readTextFile(name), path, visited);
    }
  }
}

for (const route of routes) {
  Deno.test('Fresh HTML without scripts matches Lume at ' + route, async () => {
    const record = pages.find((p) => p.logicalUrl === route)!;
    const read = (dir: string) => Deno.readTextFile(join(dir, route, 'index.html'));
    const expected = parse(await read(root)).querySelector('article.ns-prose')!;
    const response = await read(dist);
    const doc = parse(response);
    const actual = doc.querySelector('article.ns-prose')!;
    for (
      const selector of [
        '.docs-logo',
        '[data-scope="app-shell"]',
        '[data-side="bottom"]',
        '[aria-label="On this page"]',
        ...(route === '/'
          ? []
          : ['[aria-label="Breadcrumb"]', '[data-scope="sidebar"] a[aria-current="page"]']),
      ]
    ) {
      ok(doc.querySelector(selector), route + ' needs ' + selector);
    }
    const headings = [...expected.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((el) => ({
      level: Number(el.tagName[1]),
      id: el.id,
      text: el.textContent.trim(),
    }));
    deepStrictEqual(record.headings, headings);
    deepStrictEqual(
      [...doc.querySelectorAll('.manifest-reader aside a[href^="#"]')].map((a) =>
        a.getAttribute('href')
      ),
      headings.filter((h) => h.level > 1 && h.id).map((h) => '#' + h.id),
    );
    // Compare every element and attribute, normalizing only the presentation spans in TS fences.
    for (const tree of [actual, expected]) {
      for (
        const code of tree.querySelectorAll(
          'pre > code.language-typescript, pre > code.language-tsx, pre > code.language-ts',
        )
      ) {
        const source = code.textContent;
        code.textContent = source;
      }
    }
    deepStrictEqual(actual.innerHTML, expected.innerHTML);
    const twin = record.markdownTwin!;
    for (const dir of [root, dist]) {
      deepStrictEqual(await Deno.readTextFile(join(dir, twin.outputRelativePath)), twin.content);
    }
    await checkTargets(response, route);
    console.log(
      route,
      headings.length,
      'headings,',
      actual.querySelectorAll('pre').length,
      'code blocks',
    );
  });
}
