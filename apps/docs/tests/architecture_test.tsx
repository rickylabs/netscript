import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { Layout, PageContent } from '../components/layout.tsx';
import { parseBody, visit } from '../content/page.ts';
import { writeCopy } from '../content/copies.ts';
import { readSite } from '../content/site.ts';
import { partsOf } from '../tasks/page-styles.ts';
import { siteOptions } from '../tasks/options.ts';
import { FRONT_MATTER, read } from './read-site.ts';

Deno.test('Architecture ships in reading order with seven figures and matching Markdown', async () => {
  const site = await readSite(await siteOptions());
  const chapters = site.contents.find((s) => s.title === 'Architecture')!.groups.flatMap((g) =>
    g.pages
  );
  assertEquals(chapters.length, 8);
  for (const page of site.pages) {
    assertEquals(
      partsOf(page).includes('architecture'),
      chapters.some((c) => c.key === page.key),
      page.key,
    );
  }
  const manifest = await Deno.readTextFile(
    new URL('../../../.llm/tools/validation/fixtures/aspire-surface-manifest.tsv', import.meta.url),
  );
  for (
    const file of [
      'apps/docs/components/drawings/architecture.tsx',
      ...chapters.map(({ key }) =>
        'docs/content/' + (key === 'architecture' ? key + '/index' : key) + '.md'
      ),
    ]
  ) {
    const source = await Deno.readTextFile(new URL('../../../' + file, import.meta.url));
    if (/\bAspire\b/.test(source)) assertStringIncludes(manifest, file + '\t');
  }
  const numbers: string[] = [];
  for (const [i, { key }] of chapters.entries()) {
    const page = site.pages.find((p) => p.key === key);
    assert(page);
    assertEquals(page.frontMatter.type, i ? 'concept' : 'overview');
    assertEquals(page.frontMatter.status, 'shipped');
    const html = renderToString(
      <Layout site={site} page={page}>
        <PageContent site={site} page={page} />
      </Layout>,
    );
    const base = new URL(site.baseUrl).pathname;
    for (
      const [pageKey, flow] of [['architecture', 'layers'], [
        'architecture/identity-and-notifications',
        'identity-flow',
      ], ['architecture/web-and-desktop', 'render-flow']]
    ) {
      if (pageKey === key) assertStringIncludes(html, `data-figure="${flow}"`);
    }
    assertStringIncludes(html, `href="${base}explore/?view=system&amp;scenario=`);
    const next = chapters[i + 1]?.key ?? 'benchmarks';
    assertStringIncludes(
      html.split('class="chapter-next"')[1].split('</nav>')[0],
      `href="${base}${next}/"`,
    );
    numbers.push(...html.match(/FIG 0\d/g) ?? []);
    if (next === 'benchmarks') {
      for (
        const time of [
          '02eb0bad',
          '20:38:30.542 UTC',
          '64.92 ms',
          '+19.09 ms',
          '+21.64 ms',
          '+41.07 ms',
          '+43.41 ms',
        ]
      ) assertStringIncludes(html, time);
    }
    const copy = writeCopy(page, site.baseUrl);
    assertStringIncludes(copy, new URL(next + '/', site.baseUrl).href);
    const links: string[] = [];
    visit(parseBody(copy).children, (node) => {
      if (node.type === 'link' && node.url.includes('/explore/')) links.push(node.url);
    });
    const chapterPath = page.blocks.find((block) => block.role === 'meta')!.nodes[0];
    assert(chapterPath.type === 'paragraph' && chapterPath.children[0].type === 'link');
    assertEquals(links, [new URL(chapterPath.children[0].url, site.baseUrl).href]);
  }
  assertEquals(numbers.sort(), [
    'FIG 01',
    'FIG 02',
    'FIG 03',
    'FIG 04',
    'FIG 05',
    'FIG 06',
    'FIG 07',
  ]);
});

Deno.test('relative Explorer links retain their query and fragment below a deployment prefix', async () => {
  const site = await read({
    'architecture/index.md': FRONT_MATTER +
      '\n[Path](../explore.md?path=polyglot-task&node=worker#detail)\n',
    'explore.md': FRONT_MATTER + '\nExplorer\n',
  });
  const page = site.pages.find((p) => p.key === 'architecture')!;
  const links: string[] = [];
  for (const block of page.blocks) {
    visit(block.nodes, (node) => {
      if (node.type === 'link') links.push(node.url);
    });
  }
  assertEquals(links, ['/docs/preview/explore/?path=polyglot-task&node=worker#detail']);
});
