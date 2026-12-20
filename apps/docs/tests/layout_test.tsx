import { componentPages } from '../reference/components.ts';
import { withReference } from '../reference/site.ts';
import { writeCopy } from '../content/copies.ts';
import { compareCopy } from '../content/compare-copies.ts';
import { entries } from '../tasks/search.ts';
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { Layout, PageContent } from '../components/layout.tsx';
import type { FrontMatter } from '../content/front-matter.ts';
import { readSite, type Site } from '../content/site.ts';
import { siteOptions } from '../tasks/options.ts';
import { TOOL_NAMES } from '@netscript/mcp';
import marks from '../../../docs/site/_plan/samples/design-system/marks.json' with { type: 'json' };
import { removeUnusedValues } from '../tasks/styles.ts';
import { FRONT_MATTER, read } from './read-site.ts';

const STEP = '<!-- role: step -->\n## First step\n';

/** One block of every role that each page type has. */
const BLOCKS = `
<!-- role: title -->
# A title

<!-- role: lede -->
A lede.

<!-- role: meta -->
What the reader needs.

<!-- role: body -->
A body.

<!-- role: code -->
<!-- file: src/main.ts -->
\`\`\`ts
start();
\`\`\`

<!-- role: margin-note -->
A note beside the code.

<!-- role: code -->
<!-- file: Terminal -->
\`\`\`bash
netscript generate
\`\`\`

<!-- role: result -->
\`\`\`text
Generated.
\`\`\`

<!-- role: result -->
\`\`\`text
The log of the server.
\`\`\`

<!-- role: section -->
## A section

<!-- role: table -->
| Name | Use |
| --- | --- |
| one | two |

<!-- role: caption -->
A caption.

<!-- role: callout -->
**A title.** A callout.

<!-- role: figure -->
A figure.

<!-- role: subsection -->
### Errors

<!-- role: recovery -->
**Message:** \`Error\`
**Cause:** A reason.
**Fix:** A way out.

<!-- role: tree -->
- \`src\`
  - \`main.ts\`: Yours

<!-- role: next -->
- [The other page](/b/)
`;

const TYPES: readonly FrontMatter['type'][] = [
  'start',
  'tutorial',
  'overview',
  'guide',
  'reference',
  'command',
  'concept',
  'decision',
  'utility',
];
const WITH_STEPS: readonly string[] = ['start', 'tutorial', 'guide'];
const WITH_FILES: readonly string[] = ['tutorial', 'guide'];

function source(type: FrontMatter['type'], blocks: string): string {
  const matter = FRONT_MATTER.replace('type: guide', `type: ${type}`);
  return (WITH_FILES.includes(type) ? matter : matter.replace(/touches:\n.*\n/, '')) + blocks;
}

function render(site: Site, key: string): string {
  const page = site.pages.find((page) => page.key === key);
  assert(page);
  return renderToString(
    <Layout site={site} page={page}>
      <PageContent site={site} page={page} />
    </Layout>,
  );
}

for (const type of TYPES) {
  Deno.test(`a page of the type "${type}" has a place for each block`, async () => {
    const steps = WITH_STEPS.includes(type);
    const site = await read({
      'a.md': source(type, BLOCKS + (steps ? STEP + STEP : '')),
      'b.md': source('reference', BLOCKS),
    });
    const html = render(site, 'a');
    for (
      const part of [
        '<h1 id="a-title" tabindex="-1">A title</h1>',
        'class="docs-lede"',
        'class="docs-row docs-meta"',
        'class="docs-row docs-body"',
        '<span class="code-block__folder">src/</span>main.ts',
        'A note beside the code.</p></div>',
        'Generated.',
        'The log of the server.',
        'class="docs-table"',
        'class="docs-row docs-caption"',
        'A callout.',
        'A figure.',
        'A way out.',
        'class="ns-file-tree"',
        'href="/docs/preview/b/"',
      ]
    ) assertStringIncludes(html, part);
    const numbers = [...html.matchAll(/docs-step__number docs-raised">(\d)/g)].map(([, number]) =>
      number
    );
    assertEquals(numbers, steps ? ['1', '2'] : []);
  });
}

const HOME = `
<!-- role: title -->
# A title

<!-- role: lede -->
A lede.

<!-- role: code -->
<!-- file: Terminal -->
\`\`\`bash
netscript generate
\`\`\`

<!-- role: section -->
## Four files

<!-- role: body -->
An introduction.

<!-- role: subsection -->
<!-- number: 1 -->
### Write the handler

<!-- role: margin-note -->
Runs in the service

<!-- role: code -->
<!-- file: src/main.ts -->
\`\`\`ts
start();
\`\`\`

<!-- role: section -->
<!-- layout: rows -->
## Included

<!-- role: subsection -->
<!-- mark: database -->
### Database

<!-- role: body -->
Tables.

<!-- role: code -->
\`\`\`bash
netscript db add postgres
\`\`\`

<!-- role: section -->
<!-- layout: terms -->
## Terms

<!-- role: table -->
| Name | Use |
| --- | --- |
| one | two |

<!-- role: section -->
<!-- layout: links -->
## Start here

<!-- role: subsection -->
### [The other page](/b/)

<!-- role: body -->
[Open it](/b/)
`;

Deno.test('the home page gives each section its layout', async () => {
  const site = await read({
    'index.md': source('home', HOME),
    'b.md': source('reference', BLOCKS),
  });
  const html = render(site, '');
  for (
    const part of [
      '<header class="home-hero">',
      'class="home-section home-files"',
      '<div class="home-example__head" data-number="1">',
      'Runs in the service',
      'class="home-section home-rows"',
      '<span>netscript</span> db add postgres',
      'class="home-section home-terms"',
      'class="docs-table"',
      'class="home-section home-links"',
      '<a class="docs-button docs-raised" href="/docs/preview/b/">Open it',
    ]
  ) assertStringIncludes(html, part);
  const headings = [...html.slice(html.indexOf('<article')).matchAll(/<h([1-3])/g)].map((
    [, level],
  ) => level);
  assertEquals(headings.slice(0, 3), ['1', '2', '3']);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  assertEquals(ids.length, new Set(ids).size, 'Two elements of a page have the same id');
});

Deno.test('the frame marks the page and its section, and links to existing pages only', async () => {
  const site = await read({
    'a.md': source('guide', BLOCKS),
    'b.md': source('reference', BLOCKS),
    '_data/contents.json': JSON.stringify({
      sections: [
        { title: 'Start', groups: [{ title: 'Install', pages: [] }] },
        { title: 'Learn', groups: [] },
        { title: 'Guides', groups: [{ title: 'Jobs', pages: ['a'] }] },
        { title: 'Reference', groups: [{ title: 'Packages', pages: ['b'] }] },
      ],
    }),
  });
  const html = render(site, 'a');
  assert(!html.includes('>Start<'));
  assert(!html.includes('>Learn<'));
  assertStringIncludes(html, '<a href="/docs/preview/a/" aria-current="true">Guides</a>');
  assertStringIncludes(html, '<h2 aria-current="true">Jobs</h2>');
  assertStringIncludes(
    html,
    '<a href="/docs/preview/a/" aria-current="page" class="docs-raised">Run a job</a>',
  );
  const inside = [...html.matchAll(/href="(\/[^"#]*)/g)].map(([, address]) => address);
  assertEquals(
    new Set(inside),
    new Set(['/docs/preview/', '/docs/preview/a/', '/docs/preview/b/']),
  );
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  assertEquals(ids.length, new Set(ids).size, 'Two elements of a page have the same id');
  const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id);
  assertEquals(anchors.filter((id) => !ids.includes(id)), []);
});

Deno.test('the styles keep each value that the markup of a page reads', async () => {
  const html = render(await read({ 'a.md': source('guide', BLOCKS), 'b.md': FRONT_MATTER }), 'a');
  const names = new Set([...html.matchAll(/var\((--ns-[\w-]+)/g)].map(([, name]) => name));
  assert(names.size > 0);
  for (const name of names) {
    const styles = `:root{${name}:1}`;
    assertEquals(removeUnusedValues(styles), styles, `Add ${name} to tasks/styles.ts`);
  }
});

Deno.test('the styles lose each value that nothing reads', () => {
  assertEquals(
    removeUnusedValues(
      ':root{--ns-used:1;--ns-step:var(--ns-last);--ns-last:2;--docs-own:3}p{top:var(--ns-used)}',
    ),
    ':root{--ns-used:1;--docs-own:3}p{top:var(--ns-used)}',
  );
});

Deno.test('a registry example precedes its signature and shares its links with Markdown and search', async () => {
  const input = await read({
    '_data/contents.json': JSON.stringify({ sections: [{ title: 'Reference', groups: [] }] }),
  });
  const pages = componentPages(
    {
      inputHash: 'test',
      presets: [],
      componentCssSources: [],
      styleCssSources: {},
      components: [{
        name: 'sample',
        symbol: 'Sample',
        description: 'A sample control.',
        example: '<Sample />',
        source: 'sample.tsx',
        signatures: ['function Sample(): VNode'],
        props: [],
        cssTokens: [],
      }],
    },
    input.baseUrl,
    'https://example.com/source/',
  );
  const site = withReference(input, pages, 'https://example.com/source/');
  const page = pages[1];
  const html = render(site, page.key);
  assertStringIncludes(
    html,
    'src="/docs/preview/assets/fresh-ui/preview/?component=sample&amp;theme=',
  );
  assert(html.indexOf('<iframe') < html.indexOf('function Sample()'));
  assertStringIncludes(html, 'href="#signature"');
  assert(!html.includes('builder.js') && !html.includes('fresh-ui/docs.css'));
  const copy = writeCopy(page, site.baseUrl);
  assertStringIncludes(copy, '<Sample />');
  assertEquals(compareCopy(html, copy, new URL(page.key + '/', site.baseUrl).href), []);
  assert(
    entries(site).some((hit) =>
      hit.url === '/docs/preview/design-system/components/sample/#signature'
    ),
  );
});

Deno.test('the home page uses the registered tool count and the charts and notification marks', async () => {
  const written = await readSite({
    ...await siteOptions(),
    baseUrl: 'https://example.com/docs/preview/',
    preview: false,
    testPages: undefined,
  });
  const site = withReference(written, [], 'https://example.com/source/');
  const home = render(site, '');
  assertStringIncludes(home, `and ${TOOL_NAMES.length} MCP tools.`);
  for (
    const [title, paths] of [['Charts', marks.charts], ['Notifications', marks.notify]] as const
  ) {
    const row = home.split('class="home-row"').find((part) => part.includes('>' + title + '</h3>'));
    assert(row, title);
    for (const path of paths) assertStringIncludes(row, `d="${path}"`);
  }
  assertEquals(home.match(/href="\/docs\/preview\/reference\/"\s*>Reference<\/a>/g)?.length, 2);
  assertStringIncludes(home, 'href="/docs/preview/create/"');
  assert(!home.includes('>Learn<'));
  assertStringIncludes(render(site, 'benchmarks'), 'aria-label="Pages in Start"');
});

Deno.test('the reference hub and sidebars connect modules, commands and components in two links', async () => {
  for (
    const [baseUrl, prefix] of [
      ['https://example.com/docs/preview/', '/docs/preview/'],
      ['https://example.com/', '/'],
    ] as const
  ) {
    const input = await read({
      '_data/contents.json': JSON.stringify({ sections: [{ title: 'Reference', groups: [] }] }),
    }, { baseUrl });
    const sample = (await read({ 'a.md': source('reference', '') }, { baseUrl })).pages[0];
    const pages = [
      ['reference/charts', '@netscript/charts'],
      ['reference/charts/a2ui', '@netscript/charts/a2ui'],
      ['reference/cli/service-add', 'netscript service add'],
      ['reference/cli/service-add/generated', 'netscript service add (generated)'],
      ['design-system/components', 'Components'],
      ['design-system/components/button', 'Button'],
    ].map(([key, title]) => ({
      ...sample,
      key,
      frontMatter: {
        ...sample.frontMatter,
        title,
        type: title.startsWith('netscript ') ? 'command' as const : 'reference' as const,
      },
    }));
    const site = withReference(input, pages, 'https://example.com/source/');
    const hubHtml = render(site, 'reference');
    const hub = hubHtml.split('<article')[1].split('</article>')[0];
    const hubSidebar = hubHtml.split('aria-label="Pages in Reference"')[1].split('</nav>')[0];
    assert(!hubHtml.includes('aria-label="Breadcrumb"'));
    assert(!hubSidebar.includes('>All reference</a>'));
    assertStringIncludes(hubSidebar, '<h2 aria-current="true">All reference</h2>');
    assertStringIncludes(hubSidebar, 'href="#netscriptcharts">@netscript/charts</a>');
    assertStringIncludes(hubSidebar, 'href="#service">service</a>');
    assertStringIncludes(hub, 'Web, UI and charts');
    assertStringIncludes(hub, '>./a2ui</a>');
    assertStringIncludes(hub, '>service add</a>');
    assertStringIncludes(hub, 'https://example.com/source/packages/bench/README.md');
    assertStringIncludes(hub, 'CLI commands');
    assertStringIncludes(hub, 'Fresh UI components');
    assertStringIncludes(
      hub,
      `<p>Browse <a href="${prefix}design-system/components/">all Fresh UI components</a> or open one directly.</p>`,
    );
    const ids = Array.from(hub.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
    assertEquals(ids.length, new Set(ids).size);
    const idSet = new Set(ids);
    for (const [, target] of hubSidebar.matchAll(/href="#([^"]+)"/g)) {
      assert(idSet.has(target), `missing hub anchor #${target}`);
    }
    for (const { key } of pages) {
      assertStringIncludes(hub, `href="${prefix}${key}/"`);
      const html = render(site, key);
      const sidebar = html.split('aria-label="Pages in Reference"')[1].split('</nav>')[0];
      assertStringIncludes(sidebar, `href="${prefix}reference/">All reference</a>`);
      assertStringIncludes(sidebar, `href="${prefix}${key}/" aria-current="page"`);
      assertStringIncludes(html, `href="${prefix}reference/" aria-current="true">Reference</a>`);
    }
  }
});
