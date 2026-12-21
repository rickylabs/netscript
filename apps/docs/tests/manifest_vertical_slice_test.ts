import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join, resolve } from '@std/path';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { enhanceCode, loadManifest, SLICE } from '../content/manifest-loader.ts';
import { type Hit, rank } from '../client/rank.ts';
import { type Corpus, guideUrl, readIndex } from '../content/explorer-model.ts';
import { siteOptions } from '../tasks/options.ts';

Deno.test('contextual enhancement changes only TS syntax spans inside a code fence', () => {
  const source =
    '<pre><code class="language-ts hljs language-typescript">const n = &lt;T&gt;(&amp;value);\n</code></pre>';
  const frame = '<div class="ns-tabbed"><code>inline</code>' + source +
    '<script>run()</script></div>';
  const result = enhanceCode(frame);
  assertStringIncludes(result, 'class="code-keyword"');
  assertEquals(result.replace(/<\/?span(?: class="code-[a-z]+")?>/g, ''), frame);
});

Deno.test('the reader rejects a different compiler version or mount', async () => {
  const file = await Deno.makeTempFile();
  try {
    await Deno.writeTextFile(
      file,
      JSON.stringify({
        schemaVersion: 1,
        baseUrl: 'https://example.org/next/',
        releaseVersion: 'example',
        outputDirectory: 'lume-abc',
      }),
    );
    await assertRejects(
      () => loadManifest(file, 'https://example.org/next/preview/', 'example'),
      Error,
      'mount',
    );
    await assertRejects(
      () => loadManifest(file, 'https://example.org/next/', 'other'),
      Error,
      'release',
    );
  } finally {
    await Deno.remove(file);
  }
});

// The dedicated task runs these against real Nitro captures. Ordinary unit tests need no build.
const file = Deno.env.get('DOCS_SITE_MANIFEST');
if (file) {
  const app = fromFileUrl(new URL('../', import.meta.url));
  const dist = join(app, '.generated/manifest-preview');
  const read = (path: string) => Deno.readTextFile(join(dist, path));
  Deno.test('the compiled site and Fresh responses pass DOM and negative controls', async () => {
    const result = await new Deno.Command(Deno.execPath(), {
      cwd: join(app, '../../docs/site'),
      args: [
        'test',
        '--frozen',
        '--allow-read',
        '_plugins/manifest-fixture.ts',
        '--',
        resolve(file),
        dist,
        ...SLICE,
      ],
      stdout: 'inherit',
      stderr: 'inherit',
    }).output();
    assert(result.success);
  });

  Deno.test('the slice has real tabs, callouts, API tables, tree, examples, pagination and mounted links', async () => {
    const { baseUrl, tokens } = await siteOptions();
    const { manifest } = await loadManifest(file, baseUrl, tokens.version);
    const url = (path: string) => resolveDocsUrl(baseUrl, path);
    const checks = [
      ['definePage', 'code-function', url('/web-layer/partials/')],
      ['definePartial', 'id="definepartial-the-route-in-one-definition"'],
      ['ns-file-tree--root', 'ns-callout'],
      [
        '<iframe',
        url('/assets/fresh-ui/preview/?component=button'),
        'data-preview-url="' + url('/assets/fresh-ui/preview/'),
      ],
      ['ns-api-table', 'ns-callout', 'rel="prev"', 'rel="next"'],
      [url('/design-system/token-contract/'), 'data-builder-frame'],
      ['Theme architecture'],
      ['role="tablist"', 'role="tabpanel"'],
      ['ns-hero', 'ns-cards-grid', 'data-ns-runtime-group', 'ns-diagram'],
    ];
    const search: Hit[] = JSON.parse(await read('search.json'));
    const entities = readIndex(JSON.parse(await read('explore/graph-index.json')));
    const { sections }: Corpus = JSON.parse(await read('explore/guidance.json'));
    const base = new URL(baseUrl);
    const ids = new Map<string, Set<string>>();
    for (
      const address of new Set([
        ...search.map((hit) => hit.url),
        ...entities.map((entity) => entity.href),
        ...sections.map((s) => guideUrl(baseUrl, s.slug, s.anchor ?? s.section)),
      ])
    ) {
      assertInMount(address, base);
      const target = new URL(address, base);
      if (target.origin !== base.origin) continue;
      const path = target.pathname.slice(base.pathname.length) + 'index.html';
      if (!ids.has(path)) {
        const html = await read(path);
        ids.set(path, new Set(Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1])));
      }
      if (target.hash) {
        assert(ids.get(path)!.has(decodeURIComponent(target.hash.slice(1))), address);
      }
    }
    for (const [i, route] of SLICE.entries()) {
      const html = await read(route + 'index.html');
      for (const text of checks[i]) assertStringIncludes(html, text);
      const page = manifest.pages.find((p) => p.logicalUrl === route)!;
      assert(
        rank(search, page.title).some((h) => h.url === url(route)),
        route + ' absent from search',
      );
      assert(
        entities.some((e) => e.kind === 'Guide' && e.href === new URL(url(route), baseUrl).href),
        route + ' absent from Explorer',
      );
    }
  });
}
