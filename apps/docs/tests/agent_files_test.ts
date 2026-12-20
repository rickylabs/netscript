import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { join } from '@std/path';
import type { Code } from 'mdast';
import { renderToString } from 'preact-render-to-string';
import { CodeBlock } from '../components/code/block.tsx';
import { writeLlmsIndex, writePageList } from '../content/agent-files.ts';
import type { CodeBlock as PreparedCodeBlock } from '../content/code/model.ts';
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

Deno.test('prepared Step 4 code blocks match between rendered HTML and Markdown copies', async () => {
  const site = await read({
    'guides/step4.md': `${FRONT_MATTER}<!-- role: title -->
# Prepared blocks

<!-- role: code -->
\`\`\`ts
placeholder();
\`\`\`
`,
  });
  const page = site.pages.find(({ key }) => key === 'guides/step4')!;
  const codeBlock = page.blocks.find(({ role }) => role === 'code')!;
  const filesNode: Code = {
    type: 'code',
    lang: 'ts',
    value: 'placeholder();',
    data: {
      block: {
        type: 'files',
        id: 'b1',
        cards: [{
          id: 1,
          name: 'run',
          signature: [[['function run(): void', 'keyword']]],
          source: '@netscript/sdk',
        }],
        files: [
          {
            kind: 'file',
            name: 'src/a.ts',
            language: 'ts',
            lines: [{ tokens: [['run();', '', 1]] }],
          },
          {
            kind: 'file',
            name: 'src/b.ts',
            language: 'ts',
            lines: [{ tokens: [['export const ok = true;']] }],
          },
        ],
      } satisfies PreparedCodeBlock,
    },
  };
  const changesNode: Code = {
    type: 'code',
    lang: 'ts',
    value: '',
    data: {
      block: {
        type: 'changes',
        id: 'b2',
        cards: [],
        versions: ['0.0.11', '0.0.12'],
        file: {
          kind: 'file',
          name: 'src/diff.ts',
          language: 'ts',
          lines: [
            { tokens: [['oldCall();']], change: 'removed' },
            { tokens: [['newCall();']], change: 'added' },
          ],
        },
      } satisfies PreparedCodeBlock,
    },
  };
  const casesNode: Code = {
    type: 'code',
    lang: 'ts',
    value: '',
    data: {
      block: {
        type: 'cases',
        id: 'b3',
        cards: [],
        name: 'src/error.ts',
        cases: [{
          label: 'Wrong type',
          lines: [{ tokens: [['bad(123);']], change: 'wrong' }],
          error: { line: 0, message: 'Argument of type number is not assignable.' },
        }],
      } satisfies PreparedCodeBlock,
    },
  };
  const preparedPage = {
    ...page,
    blocks: page.blocks.map((block) =>
      block === codeBlock ? { ...block, nodes: [filesNode, changesNode, casesNode] } : block
    ),
  };
  const copy = writeCopy(preparedPage, BASE);
  assertStringIncludes(copy, '```ts title="src/a.ts"\nrun();\n```');
  assertStringIncludes(copy, '```ts title="src/b.ts"\nexport const ok = true;\n```');
  assertStringIncludes(copy, 'Changes from 0.0.11 to 0.0.12:');
  assertStringIncludes(copy, '```diff title="src/diff.ts"\n-oldCall();\n+newCall();\n```');
  assertStringIncludes(copy, 'Argument of type number is not assignable.');
  const renderedHtml = `<article><h1>Prepared blocks</h1>${
    [filesNode, changesNode, casesNode].map((node) => renderToString(CodeBlock({ node }))).join('')
  }</article>`;
  assertEquals(compareCopy(renderedHtml, copy, `${BASE}guides/step4/`), []);
});
