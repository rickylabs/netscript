import { assertEquals, assertExists, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, join } from '@std/path';
import type { Code } from 'mdast';
import type { CheckCode, CheckedSnippet, Snippet, TypedName } from '../content/code/checker.ts';
import type { CodeBlock, CodeView } from '../content/code/model.ts';
import type { Page } from '../content/page.ts';
import { readSite } from '../content/site.ts';

const FRONT_MATTER = `---
type: guide
title: Invite a member
status: shipped
task: Invite a member
when: A team grows
touches:
  - { path: invite.ts, ownership: yours }
---
`;

const TOKENS = {
  version: '1.2.3',
  'version.stable': '1.2.3',
  'version.deno': '4.5.6',
  'version.aspire': '7.8.9',
};

const ok: CheckedSnippet = { errors: [], names: [], offset: 0 };

/** Read one page with the answers that the compiler would give. */
async function readPage(
  markdown: string,
  answer: (snippet: Snippet, root: string) => Partial<CheckedSnippet> = () => ok,
  files: Record<string, string> = {},
): Promise<Page> {
  const repoRoot = await Deno.realPath(await Deno.makeTempDir({ prefix: 'netscript-docs-test-' }));
  const check: CheckCode = (snippets) =>
    Promise.resolve({
      day: '2026-12-19',
      snippets: snippets.map((snippet) => ({ ...ok, ...answer(snippet, repoRoot) })),
    });
  try {
    const all = {
      'docs/content/_data/coverage.json': '[]',
      'docs/content/_data/planned-pages.json': '{}',
      'docs/content/invite.md': FRONT_MATTER + markdown,
      ...files,
    };
    for (const [path, content] of Object.entries(all)) {
      await Deno.mkdir(dirname(join(repoRoot, path)), { recursive: true });
      await Deno.writeTextFile(join(repoRoot, path), content);
    }
    const site = await readSite({
      repoRoot,
      baseUrl: 'https://example.com/docs/',
      preview: false,
      tokens: TOKENS,
      codeCheck: { check, projectRoot: join(repoRoot, 'project'), exampleFiles: ['members.ts'] },
    });
    return site.pages.find(({ key }) => key === 'invite')!;
  } finally {
    await Deno.remove(repoRoot, { recursive: true });
  }
}

function blocksOf(page: Page): CodeBlock[] {
  return page.blocks.flatMap(({ nodes }) => nodes)
    .filter((node): node is Code => node.type === 'code').map((node) => node.data!.block!);
}

const fence = (notes: string, code: string, info = 'ts') =>
  `${notes && `<!-- ${notes} -->\n`}\`\`\`${info}\n${code}\n\`\`\`\n`;

const CODE = '<!-- role: code -->\n';

Deno.test('a block that does not compile stops the build at its line', async () => {
  const markdown = `Text.\n\n${CODE}${fence('file: a.ts', 'const a = 1;\na.b;')}`;
  const error = await assertRejects(
    () =>
      readPage(markdown, () => ({
        errors: [{ line: 1, message: "TS2339 [ERROR]: Property 'b' does not exist." }],
      })),
    Error,
  );
  assertStringIncludes(
    error.message,
    "docs/content/invite.md:16 TS2339 [ERROR]: Property 'b' does not exist.",
  );
});

Deno.test('the compiler reads the code with its file, and skips a block with a reason', async () => {
  const seen: Snippet[] = [];
  await readPage(
    CODE + fence('file: services/a.ts (excerpt)', 'a;') + '\n' + CODE +
      fence('file: b.ts', 'b;', 'ts no-check: The old version') + '\n' + CODE +
      fence('file: c.tsx', 'c;', 'tsx') + '\n' + fence('', 'ls', 'bash'),
    (snippet) => (seen.push(snippet), ok),
  );
  assertEquals(seen, [
    { file: 'services/a.ts', text: 'a;', extension: 'ts' },
    { file: 'c.tsx', text: 'c;', extension: 'tsx' },
  ]);
});

Deno.test('the files of one block become tabs, and the layout prints no name', async () => {
  const page = await readPage(
    CODE + fence('file: src/a.ts | focus: line 2', 'a;\nb;') + fence('file: src/b.ts', 'c;'),
  );
  const [block, check] = blocksOf(page);
  assertEquals(page.blocks[0].notes, { focus: 'line 2' });
  if (block.type !== 'files') throw new Error(block.type);
  assertEquals(block.files.map(({ name }) => name), ['src/a.ts', 'src/b.ts']);
  assertEquals(block.files[0].lines.map(({ number, focus }) => [number, focus]), [
    [1, undefined],
    [2, true],
  ]);
  assertEquals(check, { type: 'check', day: '2026-12-19', version: '1.2.3' });
});

Deno.test('two versions of a file become one list of changes', async () => {
  const [block] = blocksOf(
    await readPage(
      CODE + fence('file: a.ts | version: Stable', 'a;\nport;') +
        fence('file: a.ts | version: Next', 'a;\nhost;'),
    ),
  );
  if (block.type !== 'changes') throw new Error(block.type);
  assertEquals(block.versions, ['Stable', 'Next']);
  assertEquals(block.file.lines.map(({ change, number }) => [change, number]), [
    [undefined, undefined],
    ['removed', undefined],
    ['added', undefined],
  ]);
});

const CASES = CODE + fence('file: a.ts | case: With an email', 'send({ email });') +
  fence('file: a.ts | case: Without | error: TS2345 | cause: It needs an address.', 'send({});');

Deno.test('an example shows the message of the compiler at the code that it rejects', async () => {
  const [block] = blocksOf(
    await readPage(CASES, ({ expected }) =>
      expected
        ? {
          offset: 6,
          errors: [{
            line: 0,
            from: 5,
            to: 7,
            message: 'TS2345 [ERROR]: Wrong argument.\n  Reason.',
          }],
        }
        : { offset: 6 }),
  );
  if (block.type !== 'cases') throw new Error(block.type);
  const [correct, wrong] = block.cases;
  assertEquals(correct.error, undefined);
  assertEquals(wrong.error, {
    line: 0,
    message: 'TS2345 [ERROR]: Wrong argument.',
    cause: 'It needs an address.',
  });
  assertEquals(wrong.lines[0].number, 7);
  assertEquals(wrong.lines[0].change, 'wrong');
  assertEquals(wrong.lines[0].tokens.filter(([, , , marked]) => marked), [['{}', '', 0, true]]);
});

Deno.test('an example without its error stops the build', async () => {
  const error = await assertRejects(() => readPage(CASES), Error);
  assertStringIncludes(error.message, 'The compiler does not report TS2345 in this block.');
});

Deno.test('a note that names nothing stops the build', async () => {
  for (
    const [markdown, message] of [
      [CODE + fence('file: a.ts | focus: line 9', 'a;'), 'which has 1.'],
      [CODE + fence('file: a.ts', 'a;') + fence('file: a.ts', 'b;'), 'needs its own name'],
      [CODE + fence('file: a.ts | version: Next', 'a;'), 'A change needs two blocks'],
      [CODE + fence('file: a.ts | case: One', 'a;'), 'needs at least two blocks'],
      [CODE + fence('file: a.ts', 'a;', 'ts no-check'), 'no-check:<nonblank reason>'],
    ]
  ) {
    const error = await assertRejects(() => readPage(markdown), Error);
    assertStringIncludes(error.message, message);
    assertStringIncludes(error.message, 'docs/content/invite.md:');
  }
});

/** A name on line 0 with the text of the language server. */
function typed(text: string, column: number, hover: string, rest: Partial<TypedName>): TypedName {
  return { text, line: 0, column, hover: `\`\`\`tsx\n${hover}`, uri: '', target: 0, ...rest };
}

Deno.test('a type card is in the page once and links to the definition', async () => {
  const code = "import { safe } from '@netscript/sdk/client';\nsafe(db);";
  const page = await readPage(
    CODE + fence('file: a.ts', code) + '\n' + CODE + fence('file: b.ts', code),
    (_snippet, root) => ({
      names: [
        typed('safe', 9, '(alias) function safe(): void\n```\nCalls `a`. More text.\n\n*@param*', {
          uri: `file://${root}/packages/sdk/src/client/mod.ts`,
        }),
        typed('db', 5, '(alias) const db: {\n    a: string;\n}\n```\n', {
          line: 1,
          uri: `file://${root}/project/members.ts`,
          target: 1,
        }),
      ],
    }),
    { 'project/members.ts': '/** Text. */\nexport const db = {\n  a: 1,\n};\nother();\n' },
  );
  const [first, second] = blocksOf(page) as CodeView[];
  assertEquals(second.cards, []);
  assertEquals(
    first.cards.map(({ id, name, docs, source, href, definition }) => ({
      ...{ id, name, docs, source, href, definition },
    })),
    [
      {
        id: 1,
        name: 'safe',
        docs: 'Calls `a`.',
        source: '@netscript/sdk/client',
        href: 'https://jsr.io/@netscript/sdk/doc/client/~/safe',
        definition: undefined,
      },
      { id: 2, name: 'db', docs: undefined, source: 'members.ts', href: undefined, definition: 0 },
    ],
  );
  if (first.type !== 'files') throw new Error(first.type);
  assertEquals(first.files[0].lines[1].tokens, [['safe('], ['db', '', 2], [');']]);
  assertEquals(first.data, '/docs/types/invite.json');
  const [definition] = page.types!.definitions;
  assertEquals(definition.lines.map((line) => line.map(([text]) => text).join('')), [
    'export const db = {',
    '  a: 1,',
    '};',
  ]);
  assertExists(definition.href);
});

Deno.test('a definition on the same page is a link to its line', async () => {
  const page = await readPage(
    CODE + fence('file: a.ts', 'const a = 1;') + '\n' + CODE + fence('file: b.ts', 'a;'),
    ({ file }, root) =>
      file === 'b.ts'
        ? { names: [typed('a', 0, 'const a: 1\n```\n', { uri: `file://${root}/project/a.ts` })] }
        : ok,
  );
  const [first, second] = blocksOf(page) as CodeView[];
  assertEquals(second.cards[0].href, '#code-1-1');
  if (first.type !== 'files') throw new Error(first.type);
  assertEquals(first.files[0].lines[0].id, 'code-1-1');
});

Deno.test('a symbol with a reference page links to this page', async () => {
  const reference = FRONT_MATTER.replace('when:', "symbols: ['@netscript/sdk/client#safe']\nwhen:");
  const page = await readPage(
    CODE + fence('file: a.ts', "import { safe } from '@netscript/sdk/client';"),
    (_snippet, root) => ({
      names: [typed('safe', 9, '(alias) function safe(): void\n```\n', {
        uri: `file://${root}/packages/sdk/mod.ts`,
      })],
    }),
    { 'docs/content/reference/sdk/client.md': reference },
  );
  const [block] = blocksOf(page) as CodeView[];
  assertEquals(block.cards[0].href, '/docs/reference/sdk/client/');
});
