import { assertEquals } from '@std/assert';
import { COPY_GLOBS } from './check-copy.ts';
import { checkSource } from './copy-source.ts';

const rulesOf = (source: string) => checkSource(source).map(({ rule }) => rule);

Deno.test('literals, templates and sums of them are read as one text', () => {
  for (
    const source of [
      "const a = 'Simply add a queue.';",
      'const a = `Simply add ${count} queues.`;',
      "const a = 'A queue. Of ' +\n        'course, it stores jobs.';",
      "const a = [['Queues', 'Simply add a queue.']];",
      "const a = { line: isNew ? 'Add a queue.' : 'Simply add a queue.' };",
      "const a = `Add ${kind === 'queue' ? 'simply a queue' : 'a worker'}.`;",
      "const a = 'Add\\u00a0a queue, simply.';",
    ]
  ) assertEquals(rulesOf(source), ['minimiser'], source);
});

Deno.test('titles, Markdown headings and leads have the rules of a heading', () => {
  assertEquals(rulesOf("const a = { title: 'Four kinds of page' };"), ['heading-count']);
  assertEquals(rulesOf("const a = { title: old ? 'Pages' : 'Four kinds of page' };"), [
    'heading-count',
  ]);
  assertEquals(rulesOf("const a = [`# ${name}`, '## Four kinds of page'].join('\\n');"), [
    'heading-count',
  ]);
  assertEquals(rulesOf("const a = '## Pages\\n\\n## Four kinds of page\\n';"), ['heading-count']);
  assertEquals(rulesOf("const a = { eyebrow: 'One schema, two clients' };"), ['heading-pair']);
  assertEquals(rulesOf("const a = { line: 'Four kinds of page' };"), []);
  assertEquals(rulesOf("const a = { eyebrow: 'What is a queue?' };"), []);
});

Deno.test('JSX: an element is one text, with its inline elements', () => {
  for (
    const [source, rules] of [
      ['<h2>Four kinds of page</h2>', ['heading-count']],
      ['<h2>Queues are tables.</h2>', ['heading-period']],
      ['<h1>Queues are tables.</h1>', []],
      ["<h2>{'Four kinds of page'}</h2>", ['heading-count']],
      ['<p>Of <em>course</em>, a queue.</p>', ['minimiser']],
      ['<p>Of\n        course, a queue.</p>', ['minimiser']],
      ['<Part title="Or keep the pages">Text.</Part>', ['heading-orphan']],
      ['<Part title={isNew && "Or keep the pages"} />', ['heading-orphan']],
      ['<button aria-label="Simply stop" />', ['minimiser']],
      ['<p>{list.map((x) => <b>Simply {x}</b>)}</p>', ['minimiser']],
      ['<><p>Simply stop.</p></>', ['minimiser']],
      ['<p>You write one job. <Link to="/">We ship</Link> the rest.</p>', ['pitch-pair']],
    ] as const
  ) assertEquals(rulesOf(`export const a = ${source};`), [...rules], source);
});

Deno.test('code, types, addresses and errors are not read', () => {
  for (
    const source of [
      "import a from './simply add.ts';",
      "type A = 'simply add' | 'robust queue';",
      "const a = { 'simply add': 1 };",
      "throw new TypeError('Simply stop.');",
      '// Simply stop.\nconst a = 1;',
      '/** A robust queue. */\nconst a = 1;',
      'const a = <p class="robust simply">Text.</p>;',
      'const a = <p>Run <code>simply stop</code>.</p>;',
      'const a = <a href="/simply robust">Text</a>;',
      'const a = <pre>Simply stop.</pre>;',
      'const a = `Run \\`simply stop\\`.`;',
      'const a = (<T,>(x: T) => x)(1);',
      'const a = <T>(x: T) => x;',
    ]
  ) assertEquals(rulesOf(source), [], source);
});

Deno.test('a finding has the line and the column of the source, and is reported once', () => {
  const place = (source: string) =>
    checkSource(source).map(({ line, column, text }) => [line, column, text]);
  assertEquals(place("const a = 1;\nconst b = 'It\\'s a ' +\n  'robust queue.';"), [[
    3,
    4,
    'robust',
  ]]);
  assertEquals(place("const a = 'One.\\n\\nA robust queue.';"), [[1, 22, 'robust']]);
  assertEquals(place("const a = { title: 'Four kinds of page' };"), [[
    1,
    21,
    'Four kinds of page',
  ]]);
  assertEquals(
    place(
      'const a = (\n  <Card>\n    <Part title="Queues">\n      A robust queue.\n    </Part>\n  </Card>\n);',
    ),
    [[4, 9, 'robust']],
  );
});

Deno.test('an exception is a comment on the line, or above it, with a reason', () => {
  const text = "'Simply add a queue.'";
  assertEquals(rulesOf(`// copy-ok: minimiser quotes a menu\nconst a = ${text};`), []);
  assertEquals(rulesOf(`const a = ${text}; // copy-ok: minimiser quotes a menu`), []);
  assertEquals(rulesOf(`/* copy-ok: minimiser quotes a menu */\nconst a = ${text};`), []);
  assertEquals(rulesOf(`// copy-ok: minimiser\nconst a = ${text};`), ['minimiser']);
  assertEquals(rulesOf(`// copy-ok: praise quotes a menu\nconst a = ${text};`), ['minimiser']);
  assertEquals(rulesOf(`// copy-ok: minimiser quotes a menu\n\nconst a = ${text};`), ['minimiser']);
});

Deno.test('the words of the docs app are checked with the documentation', async () => {
  assertEquals(COPY_GLOBS.includes('apps/docs/content/*.ts'), true);
  assertEquals(COPY_GLOBS.includes('apps/*/README.md'), true);
  assertEquals(COPY_GLOBS.includes('tools/**/README.md'), true);
  assertEquals(COPY_GLOBS.includes('resources/examples/*/README.md'), true);
  const root = new URL('../../../apps/docs/content/', import.meta.url);
  for (const name of ['hub.ts', 'hub-packages.ts', 'benchmark-workloads.ts']) {
    assertEquals(checkSource(await Deno.readTextFile(new URL(name, root))), [], name);
  }
});
