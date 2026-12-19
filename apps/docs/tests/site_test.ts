import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, join } from '@std/path';
import { readSite, type Site, type SiteOptions } from '../content/site.ts';

const TOKENS = {
  version: '2.0.0-alpha.1',
  'version.stable': '1.2.3',
  'version.deno': '4.5.6',
  'version.aspire': '7.8.9',
};

const FRONT_MATTER = `---
type: guide
title: Run a job
status: shipped
task: Run a job in the background
when: The work takes longer than a request
touches:
  - { path: workers/jobs/send.ts, ownership: yours }
---
`;

/** Read a site whose files are given by their path under `docs/content/`. */
async function read(
  files: Record<string, string>,
  options: Partial<SiteOptions> = {},
): Promise<Site> {
  const repoRoot = await Deno.makeTempDir({ prefix: 'netscript-docs-test-' });
  try {
    const all = { '_data/coverage.json': '[]', '_data/planned-pages.json': '{}', ...files };
    for (const [path, content] of Object.entries(all)) {
      const file = join(repoRoot, 'docs/content', path);
      await Deno.mkdir(dirname(file), { recursive: true });
      await Deno.writeTextFile(file, content);
    }
    return await readSite({
      repoRoot,
      baseUrl: 'https://example.com/docs/preview/',
      preview: true,
      tokens: TOKENS,
      ...options,
    });
  } finally {
    await Deno.remove(repoRoot, { recursive: true });
  }
}

/** The message of a build that has to fail. */
async function problems(files: Record<string, string>): Promise<string> {
  return (await assertRejects(() => read(files), Error)).message;
}

const text = (site: Site, key: string): string =>
  JSON.stringify(site.pages.find((page) => page.key === key)?.blocks);

Deno.test('the version tokens get their values in text, code and front matter', async () => {
  const source = FRONT_MATTER.replace('---\n', '---\ncommands: ["netscript@{{version}} init"]\n') +
    'Needs Deno {{version.deno}} and Aspire {{version.aspire}}.\n\n' +
    '```bash\ndeno run -A jsr:@netscript/cli@{{version}} init # not {{version.stable}}\n```\n';
  const site = await read({ 'guides/jobs/run-a-job.md': source });
  const page = text(site, 'guides/jobs/run-a-job');
  assertStringIncludes(page, 'Needs Deno 4.5.6 and Aspire 7.8.9.');
  assertStringIncludes(page, 'jsr:@netscript/cli@2.0.0-alpha.1 init # not 1.2.3');
  assertEquals(site.pages[0].frontMatter.commands, ['netscript@2.0.0-alpha.1 init']);
  assertEquals(site.version, '2.0.0-alpha.1');
});

Deno.test('an unknown token stops the build with its file and line', async () => {
  const message = await problems({
    'a.md':
      `${FRONT_MATTER}\nFirst {{version.node}}.\n\n\`\`\`ts\nconst v = '{{ version }}';\n\`\`\`\n`,
    'b.md': `${FRONT_MATTER}{{versoin}}\n`,
  });
  assertStringIncludes(message, 'docs/content/a.md:11 Unknown token {{version.node}}.');
  assertStringIncludes(message, 'docs/content/a.md:14 Unknown token {{ version }}.');
  assertStringIncludes(message, 'docs/content/b.md:10 Unknown token {{versoin}}.');
  assertStringIncludes(message, '{{version}}, {{version.stable}}, {{version.deno}}');
});

Deno.test('braces of a code sample are not tokens', async () => {
  const source = `${FRONT_MATTER}\`\`\`tsx\n<p style={{ color: 'red' }}>{{ a, b }}</p>\n\`\`\`\n`;
  assertStringIncludes(text(await read({ 'a.md': source }), 'a'), "style={{ color: 'red' }}");
});

Deno.test('front matter that breaks the schema names the file and the line of the value', async () => {
  const message = await problems({
    'unknown-value.md': FRONT_MATTER.replace('ownership: yours', 'ownership: mine'),
    'unknown-field.md': FRONT_MATTER.replace('when:', 'wen:'),
    'no-type.md': FRONT_MATTER.replace('type: guide', 'type: recipe'),
    'no-touches.md': FRONT_MATTER.replace(/touches:\n.*\n/, ''),
    'bad-symbol.md': FRONT_MATTER.replace('---\n', '---\nsymbols:\n  - defineJob\n'),
    'bad-yaml.md': FRONT_MATTER.replace('title: Run', 'title: "Run'),
    'nothing.md': '# Run a job\n',
    'concept.md': FRONT_MATTER.replace('type: guide', 'type: concept'),
  });
  const lines = message.split('\n');
  const line = (file: string) => lines.filter((text) => text.startsWith(`docs/content/${file}:`));
  assertStringIncludes(line('unknown-value.md')[0], ':8 touches.0.ownership: ');
  assertEquals(line('unknown-field.md').map((text) => text.split(' ')[1]), ['when:', 'wen:']);
  assertStringIncludes(line('unknown-field.md')[1], ':6 ');
  assertStringIncludes(line('no-type.md')[0], ':2 type: ');
  assertStringIncludes(line('no-touches.md')[0], ':1 touches: ');
  assertStringIncludes(line('bad-symbol.md')[0], ':3 symbols.0: expected @netscript/<package>#');
  assertStringIncludes(line('bad-yaml.md')[0], 'docs/content/bad-yaml.md:');
  assertStringIncludes(line('nothing.md')[0], ':1 The page has no front matter');
  assertStringIncludes(line('concept.md')[0], ':7 touches: ');
});

Deno.test('a link gets the address of the page that its key or its file names', async () => {
  const site = await read({
    'index.md': `${FRONT_MATTER}[Guide](/guides/ui/theme/#colour) [Create](/create/)\n`,
    'guides/ui/theme.md': `${FRONT_MATTER}## Colour\n\n[Home](/) [Job](../jobs/run.md#check)\n`,
    'guides/jobs/run.md': `${FRONT_MATTER}## Check\n\n[Deno](https://deno.com) [up](#check)\n`,
    '_data/planned-pages.json': '{ "create": "/create/" }',
  });
  assertStringIncludes(text(site, ''), '"url":"/docs/preview/guides/ui/theme/#colour"');
  assertStringIncludes(text(site, ''), '"url":"https://example.com/docs/create/"');
  assertStringIncludes(text(site, 'guides/ui/theme'), '"url":"/docs/preview/"');
  assertStringIncludes(
    text(site, 'guides/ui/theme'),
    '"url":"/docs/preview/guides/jobs/run/#check"',
  );
  assertStringIncludes(text(site, 'guides/jobs/run'), '"url":"https://deno.com"');
  assertStringIncludes(text(site, 'guides/jobs/run'), '"url":"#check"');
});

Deno.test('an unknown page key stops the build with its file and line', async () => {
  const message = await problems({
    'a.md': `${FRONT_MATTER}Text.\n\n- [Gone](/guides/gone/)\n- [File](./gone.md)\n`,
  });
  assertStringIncludes(message, 'docs/content/a.md:12 No page has the address "/guides/gone/".');
  assertStringIncludes(message, 'docs/content/a.md:13 No page has the address "./gone.md".');
});

Deno.test('a written page cannot stay in the list of planned pages', async () => {
  const message = await problems({
    'create.md': FRONT_MATTER,
    '_data/planned-pages.json': '{ "create": "/create/" }',
  });
  assertStringIncludes(message, '_data/planned-pages.json:1 "create" has a Markdown file now.');
});

Deno.test('a page lists the current pages and sections that it replaces', async () => {
  const row = (source: string, target?: string, group = 0) => ({ source, group, target });
  const site = await read({
    'guides/ui/theme.md': FRONT_MATTER,
    '_data/coverage.json': JSON.stringify([
      row('web-layer/how-to/theme.md#pick', '/guides/ui/theme/', 3),
      row('web-layer/index.md', '/guides/ui/theme/'),
      row('quickstart.vto', '/start/', 7),
      row('why.vto'),
    ]),
  });
  assertEquals(site.pages[0].replaces, ['/web-layer/how-to/theme/#pick', '/web-layer/']);
  assertEquals(site.groups, [0, 3]);
});

Deno.test('a comment gives its block a role, and folders with an underscore are not pages', async () => {
  const source = `${FRONT_MATTER}
<!-- role: code -->
<!-- file: send.ts (excerpt) | focus: line 3 | point at: Idempotency-Key -->
\`\`\`ts
send();
\`\`\`
`;
  const site = await read({ 'a.md': source, '_facts/a.md': 'Not a page' });
  assertEquals(site.pages.map((page) => page.key), ['a']);
  const [block] = site.pages[0].blocks;
  assertEquals([block.role, block.nodes[0].type], ['code', 'code']);
  assertEquals(block.notes, {
    file: 'send.ts (excerpt)',
    focus: 'line 3',
    'point at': 'Idempotency-Key',
  });
});

Deno.test('Markdown that the site does not render stops the build', async () => {
  const message = await problems({
    'a.md': `${FRONT_MATTER}<details>\n\n![Drawing](drawing.png)\n`,
  });
  assertStringIncludes(message, 'docs/content/a.md:10 HTML is not rendered.');
  assertStringIncludes(message, 'docs/content/a.md:12 The site does not render "image".');
});

Deno.test('headings with the same text get different anchors', async () => {
  const site = await read({
    'a.md': `${FRONT_MATTER}## Errors\n\n## Errors\n\n## \`ui:theme\` & co\n`,
  });
  const ids = site.pages[0].blocks[0].nodes.map((node) => (node.data as { id?: string }).id);
  assertEquals(ids, ['errors', 'errors-1', 'uitheme-co']);
});
