import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { Layout, PageContent } from '../components/layout.tsx';
import { visit } from '../content/page.ts';
import { writeCopy } from '../content/copies.ts';
import { readSite } from '../content/site.ts';
import { siteOptions } from '../tasks/options.ts';
import { FRONT_MATTER, read } from './read-site.ts';

Deno.test('Architecture ships in reading order with seven figures and matching Markdown', async () => {
  const site = await readSite(await siteOptions());
  const chapters = site.contents.find((s) => s.title === 'Architecture')!.groups.flatMap((g) =>
    g.pages
  );
  assertEquals(chapters.length, 8);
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
    assertStringIncludes(html, `href="${base}explore/?`);
    const next = chapters[i + 1]?.key ?? 'benchmarks';
    assertStringIncludes(
      html.split('class="chapter-next"')[1].split('</nav>')[0],
      `href="${base}${next}/"`,
    );
    numbers.push(...html.match(/FIG 0\d/g) ?? []);
    if (next === 'benchmarks') {
      for (
        const time of [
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
    assertStringIncludes(copy, new URL('explore/', site.baseUrl).href + '?');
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
