import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { join } from '@std/path';
import { writeLlmsIndex, writePageList } from '../content/agent-files.ts';
import { compareCopy } from '../content/compare-copies.ts';
import { writeCopy } from '../content/copies.ts';
import { FilesystemDocsCorpus } from '../../../packages/mcp/src/infrastructure/filesystem-docs-corpus.ts';
import { FRONT_MATTER, read } from './read-site.ts';

const BASE = 'https://example.com/docs/preview/';
const PAGE = `${FRONT_MATTER}<!-- role: title -->
# Run a job

<!-- role: lede -->
Use \`defineJob\` in your [service](/guides/b/).

<!-- role: code -->
<!-- file: src/job.ts -->
\`\`\`ts
run('a & b');
\`\`\`

<!-- role: callout -->
**The job runs twice.** Make it safe to repeat.

<!-- role: table -->
| Name | Use |
| --- | --- |
| \`one\` | two \\| three |
`;

async function copyOf(source: string): Promise<string> {
  const site = await read({ 'guides/a.md': source, 'guides/b.md': FRONT_MATTER });
  return writeCopy(site.pages.find(({ key }) => key === 'guides/a')!, BASE);
}

Deno.test('a Markdown copy has the text of the page without the roles', async () => {
  const copy = await copyOf(PAGE);
  assertEquals(
    copy,
    `---
title: Run a job
description: Run a job in the background. The work takes longer than a request.
url: https://example.com/docs/preview/guides/a/
---

# Run a job

Use \`defineJob\` in your [service](https://example.com/docs/preview/guides/b/).

\`\`\`ts title="src/job.ts"
run('a & b');
\`\`\`

> **The job runs twice.** Make it safe to repeat.

| Name | Use |
| - | - |
| \`one\` | two \\| three |
`,
  );
});

const HTML = `<article><h1>Run a job</h1>
<p>Use <code>defineJob</code> in your <a class="x" href="/docs/preview/guides/b/">service</a>.</p>
<figure class="ns-code"><button data-clipboard="run('a &amp; b');"></button></figure>
<aside><p><strong>The job runs twice.</strong> Make it safe to repeat.</p></aside>
<table><tr><td><code>one</code></td><td>two | three</td></tr></table></article>`;

Deno.test('a missing heading, code block, name or link is reported for both forms', async () => {
  const copy = await copyOf(PAGE);
  const address = `${BASE}guides/a/`;
  assertEquals(compareCopy(HTML, copy, address), []);
  const parts: readonly (readonly [string, RegExp, string])[] = [
    ['headings', /<h1>.*<\/h1>/, '# Run a job\n'],
    ['code blocks', /<figure[\s\S]*<\/figure>/, '```ts title="src/job.ts"\nrun(\'a & b\');\n```\n'],
    ['names in code', /<code>defineJob<\/code>/, '`defineJob`'],
    ['links', /<a .*<\/a>/, '[service](https://example.com/docs/preview/guides/b/)'],
  ];
  for (const [kind, html, markdown] of parts) {
    const [inHtml, ...moreHtml] = compareCopy(HTML.replace(html, ''), copy, address);
    assertStringIncludes(inHtml, `${address} is missing the ${kind} entry from its Markdown copy:`);
    assertEquals(moreHtml, []);
    const [inCopy, ...moreCopy] = compareCopy(HTML, copy.replace(markdown, ''), address);
    assertStringIncludes(inCopy, `The Markdown copy of ${address} is missing the ${kind} entry:`);
    assertEquals(moreCopy, []);
  }
  const spacedCopy = copy.replace("run('a & b');", "run('a  &  b');");
  assertEquals(compareCopy(HTML, spacedCopy, address).length, 2);
});

Deno.test('llms.txt lists each page once with its task, and a preview names the complete docs', async () => {
  const site = await read({ 'guides/a.md': PAGE, 'guides/b.md': FRONT_MATTER });
  const options = { baseUrl: BASE, version: '2.0.0-alpha.1', pages: site.pages, reference: [] };
  const index = writeLlmsIndex(options);
  assertStringIncludes(
    index,
    '> A TypeScript framework for full-stack web apps and distributed systems.\n',
  );
  assertStringIncludes(index, '\n## Task router\n');
  assertEquals(index.split(`](${BASE}guides/a/): Run a job in the background. `).length, 2);
  assertEquals(index.includes('This preview'), false);
  assertStringIncludes(
    writeLlmsIndex({ ...options, currentSiteUrl: 'https://example.com/docs/' }),
    'The complete documentation is at https://example.com/docs/llms.txt.',
  );
});

Deno.test('the page list is the list that the MCP server makes from the copies', async () => {
  const site = await read({ 'guides/a.md': PAGE, 'guides/b.md': FRONT_MATTER });
  const copies = new Map(site.pages.map((page) => [page.key, writeCopy(page, BASE)]));
  const folder = await Deno.makeTempDir();
  try {
    for (const [key, copy] of copies) {
      await Deno.mkdir(join(folder, key), { recursive: true });
      await Deno.writeTextFile(join(folder, key, 'index.md'), copy);
    }
    const served = await new FilesystemDocsCorpus({ root: folder }).list();
    assertEquals(JSON.parse(writePageList(copies)), JSON.parse(JSON.stringify(served)));
    assertEquals(served.map(({ title }) => title), ['Run a job', 'Run a job']);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
  const long = new Map([['guides/a', `# A\n${'x'.repeat(5 * 1024 * 1024)}`]]);
  assertThrows(() => writePageList(long), Error, 'Markdown copy of "guides/a');
});
