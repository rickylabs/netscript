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
  const known = 'Use one of {{version}}, {{version.stable}}, {{version.deno}}, {{version.aspire}}.';
  assertEquals(message.split('\n'), [
    'The documentation has 3 errors. Correct each line below and build again.',
    `docs/content/a.md:11 The token {{version.node}} is unknown. ${known}`,
    `docs/content/a.md:14 The token {{ version }} is unknown. ${known}`,
    `docs/content/b.md:10 The token {{versoin}} is unknown. ${known} ` +
    'In a code sample, write {{ versoin }} with spaces.',
  ]);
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
    'list.md': '---\n- type: guide\n---\n',
    'two-fields.md': FRONT_MATTER.replace('ownership: yours', 'ownership: yours, line: 3, by: me'),
  });
  const found = message.split('\n').slice(1).map((line) => line.replace('docs/content/', ''));
  const field = 'The front matter field';
  assertEquals(found, [
    'bad-symbol.md:3 ' +
    `${field} "symbols.0" has the value "defineJob". Use "@netscript/<package>#<name>".`,
    'bad-yaml.md:8 ' +
    'The front matter is not valid YAML: Missing closing "quote. Correct this line.',
    'concept.md:7 The front matter of the type "concept" has no field "touches". ' +
    'Remove it, or correct its name.',
    'list.md:1 The front matter has no fields. Write each field as "name: value" on its own line.',
    'no-touches.md:1 The front matter needs the field "touches". Write a list of files.',
    `no-type.md:2 ${field} "type" has the value "recipe". Use "home", "start", "tutorial", ` +
    '"overview", "guide", "concept", "decision" or "utility".',
    'nothing.md:1 The page has no front matter. Begin the file with a line "---", the fields ' +
    '"type", "title", "status", "task" and "when", and another line "---".',
    'two-fields.md:8 The front matter field "touches.0" has no field "line". ' +
    'Remove it, or correct its name.',
    'two-fields.md:8 The front matter field "touches.0" has no field "by". ' +
    'Remove it, or correct its name.',
    'unknown-field.md:1 The front matter needs the field "when". Write text.',
    'unknown-field.md:6 The front matter of the type "guide" has no field "wen". ' +
    'Remove it, or correct its name.',
    `unknown-value.md:8 ${field} "touches.0.ownership" has the value "mine". ` +
    'Use "yours", "generated" or "guidance".',
  ]);
});

Deno.test('a link gets the address of the page that its key or its file names', async () => {
  const site = await read({
    'index.md': `${FRONT_MATTER}[Guide](/guides/ui/theme/#colour) [Create](/create/#theme)\n` +
      '[File](/guides/jobs/run.md)\n',
    'guides/index.md': `${FRONT_MATTER}[Theme](./ui/theme.md) [Start](../index.md)\n`,
    'guides/ui/theme.md': `${FRONT_MATTER}## Colour\n\n[Home](/) [Job](../jobs/run.md#check)\n`,
    'guides/jobs/run.md': `${FRONT_MATTER}## Check\n\n[Deno](https://deno.com) [up](#check)\n`,
    '_data/planned-pages.json': '{ "create": "/create/" }',
  });
  assertStringIncludes(text(site, ''), '"url":"/docs/preview/guides/ui/theme/#colour"');
  assertStringIncludes(text(site, ''), '"url":"https://example.com/docs/create/#theme"');
  assertStringIncludes(text(site, ''), '"url":"/docs/preview/guides/jobs/run/"');
  assertStringIncludes(text(site, 'guides'), '"url":"/docs/preview/guides/ui/theme/"');
  assertStringIncludes(text(site, 'guides'), '"url":"/docs/preview/"');
  assertStringIncludes(text(site, 'guides/ui/theme'), '"url":"/docs/preview/"');
  assertStringIncludes(
    text(site, 'guides/ui/theme'),
    '"url":"/docs/preview/guides/jobs/run/#check"',
  );
  assertStringIncludes(text(site, 'guides/jobs/run'), '"url":"https://deno.com"');
  assertStringIncludes(text(site, 'guides/jobs/run'), '"url":"#check"');
});

Deno.test('a planned page leads to the site itself when it is not a preview', async () => {
  const site = await read({
    'a.md': `${FRONT_MATTER}[Create](/create/)\n`,
    '_data/planned-pages.json': '{ "create": "/create/" }',
  }, { baseUrl: 'https://example.com/docs/', preview: false });
  assertStringIncludes(text(site, 'a'), '"url":"https://example.com/docs/create/"');
});

Deno.test('an unknown page key stops the build with its file and line', async () => {
  const message = await problems({
    'a.md': `${FRONT_MATTER}Text.\n\n- [Gone](/guides/gone/)\n- [File](./gone.md)\n`,
  });
  const advice = 'Correct it, or add the page to docs/content/_data/planned-pages.json.';
  assertEquals(message.split('\n'), [
    'The documentation has 2 errors. Correct each line below and build again.',
    `docs/content/a.md:12 The link "/guides/gone/" leads to no page. ${advice}`,
    `docs/content/a.md:13 The link "./gone.md" leads to no page. ${advice}`,
  ]);
});

Deno.test('a written page cannot stay in the list of planned pages', async () => {
  const message = await problems({
    'create.md': FRONT_MATTER,
    '_data/planned-pages.json': '{\n  "start": "/start/",\n  "create": "/create/"\n}\n',
  });
  assertEquals(message.split('\n'), [
    'The documentation has 1 error. Correct each line below and build again.',
    'docs/content/_data/planned-pages.json:3 The planned page "create" has a Markdown file now. ' +
    'Remove its entry here.',
  ]);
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
  assertStringIncludes(
    message,
    'a.md:10 The site does not render the HTML <details>. Use Markdown.',
  );
  assertStringIncludes(
    message,
    'a.md:12 The site does not render the Markdown element "image". Remove it, or add it to ',
  );
});

Deno.test('headings with the same text get different anchors', async () => {
  const site = await read({
    'a.md': `${FRONT_MATTER}## Errors\n\n## Errors\n\n## \`ui:theme\` & co\n`,
  });
  const ids = site.pages[0].blocks[0].nodes.map((node) => (node.data as { id?: string }).id);
  assertEquals(ids, ['errors', 'errors-1', 'uitheme-co']);
});
