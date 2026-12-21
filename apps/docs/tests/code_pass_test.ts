import { assertEquals, assertExists, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import type { Code } from 'mdast';
import type { CheckCode, CheckedSnippet, Snippet, TypedName } from '../content/code/checker.ts';
import type { CodeBlock, CodeView } from '../content/code/model.ts';
import type { Page } from '../content/page.ts';
import { FRONT_MATTER, read } from './read-site.ts';

const ok: Partial<CheckedSnippet> & Omit<CheckedSnippet, 'file'> = {
  errors: [],
  names: [],
  offset: 0,
};

/** Read one page with the answers that the compiler would give. */
async function readPage(
  markdown: string,
  answer: (snippet: Snippet, root: string) => Partial<CheckedSnippet> = () => ok,
  files: Record<string, string> = {},
): Promise<Page> {
  const site = await read({ 'invite.md': FRONT_MATTER + markdown, ...files }, (repoRoot) => {
    const check: CheckCode = (snippets) =>
      Promise.resolve({
        day: '2026-12-19',
        snippets: snippets.map((snippet) => ({
          ...ok,
          file: snippet.file ?? 'snippets/block.ts',
          ...answer(snippet, repoRoot),
        })),
      });
    return {
      codeCheck: { check, projectRoot: join(repoRoot, 'project'), exampleFiles: ['members.ts'] },
    };
  });
  return site.pages.find(({ key }) => key === 'invite')!;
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

Deno.test('the files of one block become tabs, and the page ends with the check', async () => {
  const page = await readPage(
    CODE + fence('file: src/a.ts | focus: line 2', 'a;\nb;') + fence('file: src/b.ts', 'c;'),
  );
  const [block, check] = blocksOf(page);
  if (block.type !== 'files') throw new Error(block.type);
  assertEquals(block.files.map(({ name }) => name), ['src/a.ts', 'src/b.ts']);
  assertEquals(block.files[0].lines.map(({ number, focus }) => [number, focus]), [
    [1, undefined],
    [2, true],
  ]);
  assertEquals(check, { type: 'check', day: '2026-12-19', version: '2.0.0-alpha.1' });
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
  assertEquals(wrong.lines[0].tokens.filter(([, , , marked]) => marked), [[
    '{',
    'punctuation',
    0,
    true,
  ], ['}', 'punctuation', 0, true]]);
});

Deno.test('an example without its error stops the build', async () => {
  const error = await assertRejects(() => readPage(CASES), Error);
  assertStringIncludes(error.message, 'The compiler does not report TS2345 in this block.');
});

Deno.test('an expected error does not hide a second error with the same code', async () => {
  const error = await assertRejects(
    () =>
      readPage(CASES, ({ expected }) =>
        expected
          ? {
            errors: [
              { line: 0, from: 5, to: 7, message: 'TS2345 [ERROR]: First argument.' },
              { line: 0, from: 5, to: 7, message: 'TS2345 [ERROR]: Second argument.' },
            ],
          }
          : ok),
    Error,
  );
  assertStringIncludes(error.message, 'TS2345 [ERROR]: Second argument.');
});

Deno.test('an expected error does not hide a matching error outside the excerpt', async () => {
  const error = await assertRejects(
    () =>
      readPage(CASES, ({ expected }) =>
        expected
          ? {
            errors: [
              { line: 0, from: 5, to: 7, message: 'TS2345 [ERROR]: Expected argument.' },
              { message: 'TS2345 [ERROR]: Outside the shown lines.' },
            ],
          }
          : ok),
    Error,
  );
  assertStringIncludes(error.message, 'TS2345 [ERROR]: Outside the shown lines.');
});

Deno.test('nested code blocks inside a list and a blockquote are prepared', async () => {
  const markdown = [
    '- First step',
    '',
    '  ```ts',
    '  const listValue = 1;',
    '  ```',
    '',
    '> ```ts',
    '> const quoteValue = 2;',
    '> ```',
    '',
  ].join('\n');
  const page = await readPage(markdown);
  const prepared: CodeBlock[] = [];
  const collect = (nodes: readonly unknown[]) => {
    for (
      const node of nodes as { type?: string; data?: { block?: CodeBlock }; children?: unknown[] }[]
    ) {
      if (node.type === 'code' && node.data?.block) prepared.push(node.data.block);
      if (Array.isArray(node.children)) collect(node.children);
    }
  };
  for (const block of page.blocks) collect(block.nodes);
  const files = prepared.filter((item) => item.type === 'files');
  assertEquals(files.length, 2);
});

Deno.test('a note that names nothing stops the build', async () => {
  for (
    const [markdown, line, message] of [
      [CODE + fence('file: a.ts | focus: line 9', 'a;'), 12, 'which has 1.'],
      [
        CODE +
        fence(
          'file: a.ts | focus: line 1 | point at: target',
          'const first = 1;\nconst target = 2;',
        ),
        12,
        'It appears on line 2.',
      ],
      [
        CODE + fence('file: a.ts | focus: line 1 | point at: missing', 'const first = 1;'),
        12,
        'It does not appear in this code block.',
      ],
      [
        CODE + fence('file: a.ts | focus: line 1 | point at: ', 'const first = 1;'),
        12,
        'needs a non-empty target.',
      ],
      [
        CODE + fence('file: a.ts | point at: first', 'const first = 1;'),
        12,
        'requires a "focus:" note on the same code block.',
      ],
      [
        CODE + fence('file: a.ts | focus: lines 4 to 2', 'a;\nb;\nc;\nd;'),
        12,
        'does not name lines of this block, which has 4.',
      ],
      [
        CODE + fence('file: a.ts | focus: lines 1, 4 to 2', 'a;\nb;\nc;\nd;'),
        12,
        'does not name lines of this block, which has 4.',
      ],
      [
        CODE + fence('file: a.ts | focus: line 1', 'const item = {\n  a: 1,\n};'),
        12,
        'splits a brace block across lines 1 to 1.',
      ],
      [
        CODE +
        fence(
          'file: a.ts | focus: lines 2 to 4',
          'if (ok) {\n  run();\n}\nconst next = {\n  a: 1,\n};',
        ),
        12,
        'splits a brace block across lines 2 to 4.',
      ],
      [
        CODE +
        fence(
          'file: a.ts | focus: lines 1 and 3',
          'const a = 1;\nconst b = 2;\nconst c = {\n  d: 3,\n};',
        ),
        12,
        'splits a brace block across lines 3 to 3.',
      ],
      [
        CODE +
        fence(
          'file: a.ts | focus: lines 2 to 3',
          'const s = `a ${\n  {\n    x: 1,\n  }.x\n} b`;',
        ),
        12,
        'splits a brace block across lines 2 to 3.',
      ],
      [
        CODE +
        fence(
          'file: Terminal | focus: line 1',
          'curl -X POST http://localhost \\\n  -d "{}"',
          'bash',
        ),
        12,
        'trailing "\\"',
      ],
      [
        CODE +
        fence(
          'file: Terminal | focus: line 1',
          'echo foo\\;#bar \\\n  baz',
          'bash',
        ),
        12,
        'trailing "\\"',
      ],
      [
        CODE +
        fence(
          'file: Terminal | focus: line 2',
          'curl -X POST http://localhost \\\n  -d "{}"',
          'bash',
        ),
        12,
        'starts mid-command on line 2 after a line continuation.',
      ],
      [CODE + fence('file: a.ts', 'a;') + fence('file: a.ts', 'b;'), 16, 'needs its own name'],
      [CODE + fence('file: a.ts | version: Next', 'a;'), 12, 'A change needs two blocks'],
      [CODE + fence('file: a.ts | case: One', 'a;'), 12, 'needs at least two blocks'],
      [CODE + fence('file: a.ts', 'a;', 'ts no-check'), 12, 'no-check:<nonblank reason>'],
    ] as const
  ) {
    const error = await assertRejects(() => readPage(markdown), Error);
    assertStringIncludes(error.message, message);
    assertStringIncludes(error.message, `docs/content/invite.md:${line} `);
  }
});

Deno.test('focus validation accepts valid lexical braces, non-contiguous spans, and non-continuing shell backslashes', async () => {
  const validBlocks = [
    fence('file: regex.ts | focus: line 1', 'const pattern = /[}]/;'),
    fence(
      'file: comment.ts | focus: line 2',
      '/* multiline comment\n   unmatched } inside comment\n*/\nconst ok = 1;',
    ),
    fence(
      'file: template.ts | focus: line 2',
      'const note = `line 1\n  unmatched } inside template\nline 3`;',
    ),
    fence(
      'file: nested.ts | focus: line 1',
      'const label = `outer ${`inner {`} end`;',
    ),
    fence(
      'file: span.ts | focus: lines 1 and 3 | point at: target',
      'const target = { a: 1 };\nconst middle = 2;\nconst other = { b: 3 };',
    ),
    fence(
      'file: style.css | focus: line 1',
      '.card { background: url(https://example.com/image.png); }',
      'css',
    ),
    fence(
      'file: data.json | focus: line 1',
      '{"}": 1}',
      'json',
    ),
    fence(
      'file: config.jsonc | focus: lines 1 to 4',
      '{\n  // }\n  "}": 1\n}',
      'jsonc',
    ),
    fence(
      'file: Terminal | focus: line 1',
      'echo path\\\\\necho next',
      'bash',
    ),
    fence(
      'file: Terminal | focus: line 2',
      '# comment ending with \\\necho run',
      'bash',
    ),
    fence(
      'file: Terminal | focus: line 2',
      'echo ok;# comment \\\necho run',
      'bash',
    ),
    fence(
      'file: Terminal | focus: line 2',
      'echo trailing-space \\ \necho run',
      'bash',
    ),
    fence(
      'file: Terminal | focus: line 2',
      "echo 'literal \\'\necho run",
      'bash',
    ),
    fence(
      'file: Terminal | focus: line 1',
      "echo 'open single quote \\\nstill inside'",
      'bash',
    ),
  ];
  for (const block of validBlocks) {
    const page = await readPage(CODE + block);
    const [prepared] = blocksOf(page);
    assertEquals(prepared.type, 'files');
  }

  // Rendering shares the same shell continuation predicate as validation.
  const shellPage = await readPage(
    CODE + fence(
      'file: Terminal',
      "echo path\\\\\necho after-escaped\n# comment \\\necho after-comment\necho ok;# sep comment \\\necho after-sep\necho foo\\;#bar \\\ncontinued\necho 'open single \\\nstill inside'\necho space \\ \necho after-space\ncurl http://localhost \\\n  -I",
      'bash',
    ),
  );
  const [shellBlock] = blocksOf(shellPage);
  assertEquals(shellBlock.type, 'files');
  if (shellBlock.type === 'files') {
    assertEquals(
      shellBlock.files[0].lines.map((line) => line.prompt),
      ['$', '$', ' ', '$', '$', '$', '$', ' ', '$', '$', '$', '$', '$', ' '],
    );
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
    { '../../project/members.ts': '/** Text. */\nexport const db = {\n  a: 1,\n};\nother();\n' },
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
  assertEquals(first.files[0].lines[1].tokens, [
    ['safe', 'function'],
    ['(', 'punctuation'],
    ['db', '', 2],
    [')', 'punctuation'],
    [';', 'punctuation'],
  ]);
  assertEquals(first.data, '/docs/preview/types/invite.json');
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
    { 'reference/sdk/client.md': reference },
  );
  const [block] = blocksOf(page) as CodeView[];
  assertEquals(block.cards[0].href, '/docs/preview/reference/sdk/client/');
});
