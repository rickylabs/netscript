import { assert, assertEquals, assertExists } from '@std/assert';
import {
  highlight,
  structuralBracesByLine,
  type Syntax,
  textOf,
  type Token,
} from '../content/code/highlight.ts';

function tokens(source: string, language = 'ts'): Token[] {
  const lines = highlight(source, language);
  assertEquals(lines.map(textOf).join('\n'), source);
  return lines.flat();
}

function expectRoles(result: Token[], roles: Partial<Record<Syntax | 'plain', string[]>>) {
  for (const [role, words] of Object.entries(roles)) {
    const found = result.filter(([, syntax]) => (syntax || 'plain') === role).map(([text]) => text);
    for (const word of words) {
      assert(found.includes(word), `${word} missing from ${role}: ${found}`);
    }
  }
}

Deno.test('the home page examples colour factories, fluent methods and TSX expressions', async () => {
  const home = await Deno.readTextFile(new URL('../../../docs/content/index.md', import.meta.url));
  function snippet(file: string) {
    const start = home.indexOf('/' + file + ' (excerpt)');
    assert(start >= 0, file);
    const match = home.slice(start).match(/```(tsx?)\n([\s\S]*?)\n```/);
    assertExists(match);
    return tokens(match[2], match[1]);
  }
  expectRoles(snippet('members.contract.ts'), {
    function: ['route', 'meta', 'errors', 'input', 'output', 'object', 'email', 'string'],
    property: ['invite', 'method', 'path', 'access', 'authentication', 'status', 'data'],
    type: ['ALREADY_MEMBER'],
    string: ["'POST'"],
    number: ['409'],
  });
  expectRoles(snippet('send-invitation.ts'), {
    function: ['defineJobHandler', 'send', 'createSuccessResult'],
    property: ['idempotencyKey', 'id', 'from', 'providerMessageId'],
    keyword: ['async', 'await'],
    string: ['`invitation-', '`'],
    punctuation: ['${', '}'],
    plain: ['payload'],
  });
  const form = snippet('invite.tsx');
  expectRoles(form, {
    function: [
      'InviteForm',
      'controlProps',
      'definePage',
      'withRoute',
      'withForm',
      'build',
      'mutate',
      'redirectTo',
    ],
    type: ['RuntimeFormState', 'z', 'input', 'FormField', 'Input', 'Button', 'InviteForm'],
    tag: ['form', 'input'],
    property: ['name', 'label', 'error', 'type', 'formProps', 'id', 'formErrors', '$route'],
    string: ["'email'", "'Email'", "'submit'"],
    keyword: ['typeof', 'async'],
    number: ['0'],
    punctuation: ['<', '>', '</', '/>', '...', '??'],
    plain: ['Send invitation', 'z'],
  });
  assertEquals(form.filter(([word, role]) => role === 'string' && word.includes('{')), []);
  assertEquals(
    form.filter(([word]) => word === 'z').map(([, role]) => role ?? 'plain'),
    ['plain', 'plain', 'type'],
  );
  expectRoles(snippet('invite-agent.ts'), {
    function: [
      'defineAiTool',
      'describe',
      'parameters',
      'input',
      'server',
      'createToolRegistry',
      'createAgentLoop',
    ],
    property: ['type', 'properties', 'defaultMaxSteps'],
  });
});

Deno.test('keywords in object keys and member names keep their local meaning', () => {
  const names = [
    'type',
    'from',
    'as',
    'default',
    'readonly',
    'get',
    'set',
    'async',
    'of',
    'in',
    'delete',
    'return',
  ];
  for (const name of names) {
    const code = `({ ${name}: input.email }); obj.${name}; obj?.${name}();`;
    assertEquals(tokens(code).filter(([word]) => word === name).map(([, role]) => role), [
      'property',
      'property',
      'function',
    ]);
  }
  expectRoles(
    tokens(
      "import { x } from 'm'; export default async () => { switch (x) { default: return x ? a : b; } }",
    ),
    {
      keyword: ['import', 'from', 'export', 'default', 'async', 'switch', 'return'],
      plain: ['a', 'b'],
    },
  );
  expectRoles(
    tokens(
      'const options = { resolveServiceUrl: () => url, send: function() {}, email: input.email };',
    ),
    {
      function: ['resolveServiceUrl', 'send'],
      property: ['email'],
      plain: ['input'],
    },
  );
});

Deno.test('type arguments, generic calls and comparisons stay outside JSX', () => {
  const source = `type Result = Promise<SafeResult<TOutput, TError>>;
function queueInvitation(x: string, y: number): Record<never, never> {
  const seen = new Set<string>();
  if (a < b && failures-- > 0) return define.page<typeof handler>(x);
  return createServiceClient<MembersContractV1>({ contract: MembersContractV1 });
}`;
  const result = tokens(source, 'tsx');
  assert(!result.some(([, role]) => role === 'tag'));
  expectRoles(result, {
    function: ['queueInvitation', 'page', 'createServiceClient'],
    type: [
      'Result',
      'Promise',
      'SafeResult',
      'TOutput',
      'TError',
      'string',
      'number',
      'Record',
      'never',
      'Set',
      'MembersContractV1',
    ],
    plain: ['a', 'b', 'failures', 'handler'],
    keyword: ['new', 'typeof'],
  });
});

Deno.test('object types and parameter annotations do not colour object values or ternary arms as types', () => {
  const result = tokens(`interface Props { label?: string; size: number }
    type Options = { enabled: boolean };
    const pick = (p: Props): unknown => p.size ? p.label : fallback;
    const config = { label: input.label, size: count } as const;`);
  expectRoles(result, {
    property: ['label', 'size', 'enabled'],
    type: ['string', 'number', 'boolean', 'unknown', 'Props'],
    plain: ['p', 'input', 'count', 'fallback'],
  });
});

Deno.test('JSX fragments, dotted components and nested children return to TypeScript', () => {
  const source =
    '<><Member.Row data-id={data.id} aria-label="ok">{data.member && <p>{data.member?.name}</p>}Send invitation</Member.Row></>';
  for (const language of ['jsx', 'tsx']) {
    expectRoles(tokens(source, language), {
      type: ['Member', 'Row'],
      tag: ['p'],
      property: ['data-id', 'aria-label', 'id', 'name', 'member'],
      string: ['"ok"'],
      plain: ['Send invitation'],
      punctuation: ['?.', '&&', '</'],
    });
    assertEquals(structuralBracesByLine(source, language), ['{}{{}}']);
  }
});

Deno.test('escaped delimiters, comments, regexes, division and nested template expressions', () => {
  const source = 'const re = /[}]/g; const ratio = a / b; // {\n' +
    '/* }\n{ */ return /a\\//i.test(x);\n' +
    'const label = `raw } ${format({ id: `${payload.id}` })}`;';
  for (const lang of ['ts', 'tsx', 'typescript', 'js', 'jsx', 'javascript']) {
    expectRoles(tokens(source, lang), {
      comment: ['// {', '/* }', '{ */'],
      string: ['/[}]/g', '/a\\//i', '`raw } '],
      punctuation: ['/', '${', '}'],
      property: ['id'],
      function: ['format', 'test'],
    });
    assertEquals(structuralBracesByLine(source, lang), ['', '', '', '{{{}}}']);
  }
  const values = [
    '0xA0',
    '0b11',
    '0o77',
    '30_000',
    '.5',
    '4.2e-3',
    '1n',
    'true',
    'false',
    'null',
    'undefined',
  ];
  expectRoles(tokens(values.join(', ')), { number: values });
});

Deno.test('JSON and CSS brace checks ignore keys, quoted values and URLs', () => {
  const json = '{"}": 1, "ok": true, "items": [false, null, "x"]}';
  for (const lang of ['json', 'jsonc']) {
    expectRoles(tokens(json, lang), {
      property: ['"}"', '"ok"'],
      string: ['"x"'],
      number: ['1', 'true', 'false', 'null'],
    });
    assertEquals(structuralBracesByLine(json, lang), ['{}']);
  }
  const css = 'main, .card, #hero { background: url(https://example.com/a); content: "}"; }';
  expectRoles(tokens(css, 'css'), {
    tag: ['main'],
    type: ['.card', '#hero', 'url'],
    property: ['background', 'content'],
  });
  assertEquals(structuralBracesByLine(css, 'css'), ['{}']);
  assertEquals(structuralBracesByLine('x', 'bash'), undefined);
});

Deno.test('shell commands, flags, environment, Python, XML and YAML', () => {
  expectRoles(
    tokens(
      'MEMBERS=local deno run --from x \\\n  --yes --name demo\ncd app && curl -X POST -H "ok" -d $DATA # done',
      'bash',
    ),
    {
      function: ['deno', 'cd', 'curl'],
      tag: ['--from', '--yes', '--name', '-X', '-H', '-d'],
      property: ['MEMBERS', '$DATA'],
      string: ['"ok"'],
      comment: ['# done'],
    },
  );
  expectRoles(tokens('def hello(): print(42)', 'python'), {
    keyword: ['def'],
    function: ['hello', 'print'],
    number: ['42'],
  });
  expectRoles(tokens('name: worker\nready: true', 'yaml'), {
    property: ['name:', 'ready:'],
    string: ['worker'],
    number: ['true'],
  });
  expectRoles(tokens('<main id="app">Text</main>', 'xml'), {
    tag: ['<main ', '>', '</main>'],
    property: ['id'],
    string: ['"app"'],
  });
});

Deno.test('JSX text braces, compound object types, TSX generic arrows, generic JSX tags, and no-space comparisons', () => {
  // P1-1: unescaped } inside JSX literal text must not leak into structuralBracesByLine
  assertEquals(structuralBracesByLine('<p>literal } brace</p>', 'tsx'), ['']);
  assertEquals(structuralBracesByLine('<p>literal } {value}</p>', 'tsx'), ['{}']);

  // P1-2: object types in unions/intersections preserve type mode while interface declarations reset
  const compound = tokens(
    'type X = { a: string } & { b: number };\n' +
      'function f(x: { a: string } | number): { a: number } | string { return x; }\n' +
      'interface I { k: boolean }\n' +
      'plainIdent;',
  );
  expectRoles(compound, {
    property: ['a', 'b', 'k'],
    type: ['X', 'I', 'string', 'number', 'boolean'],
    plain: ['x', 'plainIdent'],
  });
  assertEquals(
    compound.filter(([w]) => w === 'number').map(([, r]) => r),
    ['type', 'type', 'type'],
  );

  // P1-3: TSX generic arrows with nested >, =>, and = do not enter JSX, while JSX tags with attributes stay JSX
  for (
    const arrow of [
      'const fn = <T extends Record<string, unknown>>(x: T) => x;',
      'const fn = <T extends Map<string, Array<number>>>(x: T) => x;',
      'const fn = <T extends () => void>(x: T) => x;',
      'const fn = <T = string>(x: T) => x;',
      'const fn = <T,>(x: T): { v: T } => ({ v: x });',
    ]
  ) {
    const res = tokens(arrow, 'tsx');
    assert(!res.some(([, r]) => r === 'tag'), arrow);
    expectRoles(res, { type: ['T'], keyword: ['const'], plain: ['fn', 'x'] });
  }
  const jsxWithParenText = tokens('<FormField name="a">(note)</FormField>', 'tsx');
  expectRoles(jsxWithParenText, {
    type: ['FormField'],
    property: ['name'],
    string: ['"a"'],
    plain: ['(note)'],
  });

  // P1-4: generic JSX component tags keep attributes and children inside JSX
  const genericTag = tokens('<Select<Record<string, number>> value={x} />', 'tsx');
  expectRoles(genericTag, {
    type: ['Select', 'Record', 'string', 'number'],
    property: ['value'],
    plain: ['x'],
    punctuation: ['<', '>', '{', '}', '/>'],
  });
  assert(!genericTag.some(([, r]) => r === 'tag'));

  // P1-5: no-space comparisons and >= are not generic type arguments
  for (
    const cmp of [
      'const ok = a<b && c>d;',
      'const ok = a<b && c >= d;',
      'if (a<b) return c>d;',
      'const ok = a<b>d;',
    ]
  ) {
    const res = tokens(cmp, 'ts');
    assert(!res.some(([, r]) => r === 'type'), cmp);
    expectRoles(res, { plain: ['a', 'b'] });
  }

  // P2-1 & P2-2: optional method properties, void type vs operator, and regex literals after export default / if (...)
  const optAndRegex = tokens(
    'interface Opts { onDone?: () => void; label?: string; }\n' +
      'export default /abc/i;\n' +
      'if (cond) /def/.test(s);\n' +
      'void 0;',
  );
  expectRoles(optAndRegex, {
    function: ['onDone', 'test'],
    property: ['label'],
    type: ['Opts', 'void', 'string'],
    keyword: ['interface', 'export', 'default', 'if', 'void'],
    string: ['/abc/i', '/def/'],
  });

  // P2-3: bash escaped backslashes, comments ending with \, --flag=value, and for loops
  const shell = tokens(
    'echo ok\\\\\n' +
      'netscript --port=4200 # comment \\\n' +
      'deno --version\n' +
      'for item in a b; do echo $item; done',
    'bash',
  );
  expectRoles(shell, {
    function: ['echo', 'netscript', 'deno'],
    tag: ['--port', '--version'],
    punctuation: ['='],
    comment: ['# comment \\'],
    keyword: ['for', 'in', 'do', 'done'],
    property: ['$item'],
    plain: [' item '],
  });
  assert(!shell.some(([text, role]) => text.trim() === 'item' && Boolean(role)));
});
