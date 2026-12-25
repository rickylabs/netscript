import { assertEquals } from '@std/assert';
import { checkCopy } from './copy-policy.ts';
import {
  copiedText,
  headings,
  leads,
  openers,
  paragraphs,
  read,
  readableText,
} from './copy-text.ts';

const readText = (source: string) => readableText(source).replace(/\s+/g, ' ').trim();
const textsOf = (passages: readonly { text: string }[]) =>
  passages.map(({ text }) => text.replace(/\s+/g, ' ').trim());

const GRID = `# Queues

{{ comp.featureGrid({
  columns: 2,
  items: [
    { title: "One queue, two adapters", body: "A robust queue.", href: "/queues/", icon: "stack" },
    { title: 'Workers', body: \`Runs \${count} jobs.\`, code: "simply()" },
  ],
}) }}
`;

Deno.test('the visible fields of a component are read, its options are not', () => {
  assertEquals(
    readText(GRID),
    '# Queues One queue, two adapters A robust queue. Workers Runs jobs.',
  );
});

Deno.test('a finding inside a component has the line and the column of the source', () => {
  const found = checkCopy(GRID).map(({ rule, line, column, text }) => ({
    rule,
    line,
    column,
    text,
  }));
  assertEquals(found, [
    { rule: 'heading-pair', line: 6, column: 15, text: 'One queue, two adapters' },
    { rule: 'praise', line: 6, column: 50, text: 'robust' },
  ]);
  const line = GRID.split('\n')[5];
  assertEquals(line.slice(14, 14 + 23), 'One queue, two adapters');
  assertEquals(line.slice(49, 49 + 6), 'robust');
});

Deno.test('both forms of a component are read', () => {
  const block =
    '{{ comp callout { type: "important", title: "Three seams" } }}\nText.\n{{ /comp }}';
  assertEquals(checkCopy(block).map(({ rule }) => rule), ['heading-count']);
  const call = '{{ comp.callout({ type: "important", title: "Three seams", body: "Text." }) }}';
  assertEquals(checkCopy(call).map(({ rule }) => rule), ['heading-count']);
});

Deno.test('a string that is not finished, a brace and a quote inside a value do not end the template', () => {
  assertEquals(
    readText(
      '{{ comp.note({ body: "Close it with }} or \\"quotes\\".", x: { y: [1] } }) }} After.',
    ),
    'Close it with }} or "quotes ". After.',
  );
  assertEquals(readText('{{ if page.title }} Shown {{ /if }}'), 'Shown');
  assertEquals(readText('An open {{ marker. Shown.'), 'An open {{ marker. Shown.');
});

Deno.test('readable text and copied text keep every position', () => {
  for (const source of [GRID, GRID.replaceAll('\n', ' '), '---\ntitle: "A"\n---\n' + GRID]) {
    for (const text of [readableText(source), copiedText(source)]) {
      assertEquals(text.length, source.length);
      assertEquals(
        text.split('\n').map(({ length }) => length),
        source.split('\n').map(({ length }) => length),
      );
      assertEquals(/[\uE000\uE001]/.test(text), false);
    }
  }
});

Deno.test('headings: Markdown, HTML, the page title and the titles of components', () => {
  const source = '---\ntitle: Queue guide\n---\n# Queues\n\n## Retry `policy` {#retries}\n\n' +
    '<h3 class="x">Dead <em>letters</em></h3>\n\n{{ comp.callout({ title: "Order", body: "B." }) }}\n';
  const found = headings(source, read(source));
  assertEquals(textsOf(found), [
    'Queues',
    'Retry xxxxxxxx',
    'Dead letters',
    'Queue guide',
    'Order',
  ]);
  assertEquals(found.map(({ level }) => level), [1, 2, 3, 1, undefined]);
});

Deno.test('taglines and captions stand beside the headings', () => {
  const source = '{{ comp.hero({ title: "Queues", eyebrow: "Jobs", body: "Text." }) }}';
  assertEquals(textsOf(leads(read(source))), ['Jobs']);
});

Deno.test('a list item, a table cell and a component text are paragraphs of their own', () => {
  const source = 'First\nline.\n\n- One\n- Two\n\n| A | B |\n| --- | --- |\n| C | D |\n\n' +
    '{{ comp.cards([{ title: "E", body: "F." }]) }}';
  assertEquals(
    textsOf(paragraphs(read(source))).filter(Boolean),
    ['First line.', 'One', 'Two', 'A', 'B', 'C', 'D', 'E', 'F.'],
  );
});

Deno.test('the opening of a page is its first paragraph, and the lead of its hero', () => {
  const lead = 'The lead of the page says in one sentence what a queue stores.';
  const first = 'The first paragraph says in one sentence what a queue stores.';
  const second = first.replace('first', 'second');
  const open = (source: string) => textsOf(openers(read(source)));
  assertEquals(open(`# Queues\n\n${first}\n\n${second}\n`), [first]);
  assertEquals(
    open(`{{ comp.hero({ title: "Queues", lead: "${lead}" }) }}\n\n${first}\n`),
    [lead, first],
  );
  // Neither a line of badges nor a grid of cards is an opening paragraph.
  assertEquals(
    open(`# Queues\n\n[![JSR](a.svg)](b)\n\n{{ comp.cards([{ body: "${lead}" }]) }}\n\n${first}\n`),
    [first],
  );
});

Deno.test('positional table rows, column headers, file-tree comments and line comments are read cleanly', () => {
  const table = '{{ comp.apiTable({\n' +
    '  // A comment before a property does not hide it.\n' +
    '  columns: ["Option — name", "Effect"],\n' +
    '  rows: [["<code>--db</code>", "Choose the engine — Postgres or SQLite."]],\n' +
    '}) }}\n' +
    '{{ comp.fileTree({ items: [{ name: "runtime/", comment: "Overrides — loaded at boot" }] }) }}\n';
  assertEquals(
    checkCopy(table).map(({ rule, line }) => ({ rule, line })),
    [
      { rule: 'dash', line: 3 },
      { rule: 'dash', line: 4 },
      { rule: 'dash', line: 6 },
    ],
  );
});
