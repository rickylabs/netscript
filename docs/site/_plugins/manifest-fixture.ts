import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { deepStrictEqual, ok, throws } from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { DOMParser } from 'lume/deps/dom.ts';
import type { DocsSiteManifest, ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { isChannelSwitchLink, localReferences, validateManifest } from './manifest-validate.ts';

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
  const parent = new URL('../', baseUrl);
  for (const to of [dead.href, parent.pathname + 'web-layer/builders/']) {
    throws(
      () => validateManifest({ ...manifest, redirects: [{ ...redirects[0], to }] }),
      /Dangling|escapes/,
    );
  }
  for (
    const html of [
      `<a href="${parent.pathname}web-layer/builders/">Bad</a>`,
      `<img src='${parent.href}design-system/token-contract/'>`,
      `<iframe data-preview-url="${parent.pathname}"></iframe>`,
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
        '[data-version-switcher]',
        '.docs-page > main article.ns-prose',
        '[data-side="bottom"]',
        ...(record.headings.some((h) => h.level > 1 && h.id)
          ? ['[aria-label="On this page"]']
          : []),
        '[aria-label="Breadcrumb"]',
        '.docs-nav a[aria-current="page"]',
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
      [...doc.querySelectorAll('.docs-toc nav a')].map((a) => a.getAttribute('href')),
      headings.filter((h) => h.level > 1 && h.id).map((h) =>
        new URL(baseUrl).pathname + route.slice(1) + '#' + h.id
      ),
    );
    // Fresh adds the button that opens the list of sections on a phone.
    actual.querySelector('.docs-inpage')?.remove();
    // Fresh places component examples in their own frame. Builder styles belong to /create/.
    if (route.startsWith('/design-system/components/')) {
      expected.querySelector('link[href$="/assets/fresh-ui/docs.css"]')?.remove();
    }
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

Deno.test('captured links, frames, redirects and every ranked result stay inside the mount', async () => {
  const base = new URL(baseUrl);
  const ids = new Map<string, Set<string>>();
  const files = new Set<string>();
  const targets = new Set<string>();
  let attributes = 0;
  const visit = async (dir: string) => {
    for await (const file of Deno.readDir(join(dist, dir))) {
      const name = join(dir, file.name);
      if (file.isDirectory) {
        await visit(name);
        continue;
      }
      files.add(name);
      if (!name.endsWith('.html')) continue;
      const doc = parse(await Deno.readTextFile(join(dist, name)));
      ids.set(name, new Set([...doc.querySelectorAll('[id]')].map((el) => el.id)));
      const current = new URL(name, base);
      for (
        const el of doc.querySelectorAll(
          '[href],[src],[data-preview-url],[data-charts],meta[http-equiv="refresh"]',
        )
      ) {
        for (const attr of ['href', 'src', 'data-preview-url', 'data-charts', 'content']) {
          const value = el.getAttribute(attr);
          if (value === null || isChannelSwitchLink(el, attr, value)) continue;
          const url = new URL(
            attr === 'content' ? value.replace(/^\d+;\s*url=/i, '') : value,
            current,
          );
          if (url.origin !== base.origin) continue;
          attributes++;
          targets.add(url.href);
        }
      }
    }
  };
  await visit('');
  for (const { from, to, fragment } of redirects) {
    const html = await Deno.readTextFile(join(dist, from, 'index.html'));
    const dest = resolveDocsUrl(base, to + (fragment ? '#' + fragment : ''));
    deepStrictEqual(
      parse(html).querySelector('meta[http-equiv="refresh"]')?.getAttribute('content'),
      '0;url=' + dest,
    );
  }
  const hits: { url: string }[] = JSON.parse(await Deno.readTextFile(join(dist, 'search.json')));
  for (const hit of hits) {
    const url = new URL(hit.url, base);
    deepStrictEqual(url.origin, base.origin);
    targets.add(url.href);
  }
  for (const href of targets) {
    const url = new URL(href);
    assertInMount(url, base);
    const path = decodeURIComponent(url.pathname.slice(base.pathname.length)) +
      (url.pathname.endsWith('/') ? 'index.html' : '');
    ok(files.has(path), 'Missing ' + href);
    if (url.hash && ids.has(path)) {
      ok(ids.get(path)!.has(decodeURIComponent(url.hash.slice(1))), 'Missing fragment ' + href);
    }
  }
  console.log(
    attributes,
    'same-origin attributes,',
    hits.length,
    'search entries,',
    targets.size,
    'destinations, zero mount escapes',
  );
});
