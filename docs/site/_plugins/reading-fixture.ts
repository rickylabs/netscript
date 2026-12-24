import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { DOMParser } from 'lume/deps/dom.ts';
import { breakCode, breakName, prepareReading } from './reading.ts';

/** The pass takes the server DOM of Lume, which has the members that it uses. */
function isDocument(value: object): value is Document {
  return 'querySelector' in value;
}

function read(html: string): Element {
  const document: object = new DOMParser().parseFromString(
    `<!doctype html><html><body><article class="ns-prose">${html}</article></body></html>`,
    'text/html',
  );
  if (!isDocument(document)) throw new Error('Could not parse the fixture');
  prepareReading(document);
  return document.querySelector('article')!;
}

/** The parts of a name between its places to break. */
const parts = (html: string) =>
  html.split('<wbr>').map((part) =>
    part.replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
  );

Deno.test('short names stay whole and long names break after a slash, a dot or a word', () => {
  strictEqual(breakCode('defineService'), undefined);
  strictEqual(breakCode('deno task dev'), '<span class="w">deno task dev</span>');
  strictEqual(breakName('apps/dashboard'), '<span class="w">apps/dashboard</span>');
  deepStrictEqual(parts(breakName('@netscript/plugin-workers')), ['@netscript/plugin-workers']);
  deepStrictEqual(parts(breakName('services/orders/src/contracts/orders.v1.ts')), [
    'services/',
    'orders/',
    'src/',
    'contracts/',
    'orders.',
    'v1.ts',
  ]);
  deepStrictEqual(parts(breakName('jsr:@netscript/plugin-auth-core@0.0.12')), [
    'jsr:@netscript/',
    'plugin-auth-core@0.0.12',
  ]);
  deepStrictEqual(
    parts(breakName('@netscript/plugin-notifications-core/preferences')),
    ['@netscript/', 'plugin-notifications-core/', 'preferences'],
  );
});

Deno.test('the text of inline code never changes', () => {
  const names = [
    'createServiceClient<typeof ordersContract>({ baseUrl })',
    'netscript plugin add @netscript/plugin-workers --name jobs',
    '{ kind: "fixed-window" } | { kind: "gcra", burst?: number }',
    'DATABASE_CONNECTION_POOL_MAXIMUM_IDLE_SECONDS',
  ];
  for (const name of names) {
    const code = read(`<p><code></code></p>`).querySelector('code')!;
    code.innerHTML = breakCode(name)!;
    strictEqual(code.textContent, name);
  }
});

Deno.test('a path with a copy button breaks after a slash and keeps its text', () => {
  const path = 'contracts/versions/v1/users.contract.ts';
  const value = read(`<span class="ns-file-path__value">${path}</span>`).children[0];
  ok(value.innerHTML.includes('</span><wbr><span class="w">'));
  strictEqual(value.textContent, path);
});

Deno.test('code blocks and highlighted code stay as they are', () => {
  const html = '<pre><code>netscript init my-app --db postgres --yes</code></pre>' +
    '<p><code><span class="hljs-title">defineService</span></code></p>';
  strictEqual(read(html).innerHTML, html);
});

Deno.test('a cell has the name of its column, and a table with many columns gets a frame', () => {
  const table = (columns: number) =>
    `<table><thead><tr>${
      Array.from({ length: columns }, (_, i) => `<th>Head ${i}</th>`).join('')
    }</tr></thead><tbody><tr>${'<td>Value</td>'.repeat(columns)}</tr></tbody></table>`;
  const small = read(table(3));
  ok(small.querySelector(':scope > table.stack'));
  deepStrictEqual(
    [...small.querySelectorAll('td')].map((cell) => cell.getAttribute('data-label')),
    [null, 'Head 1', 'Head 2'],
  );
  strictEqual(small.querySelectorAll('td > span').length, 2);
  ok(read(table(4)).querySelector(':scope > .ns-table-frame > table.stack'));
  // A table with a design of its own keeps it.
  strictEqual(read('<table class="own"><tr><td>1</td></tr></table>').querySelector('.stack'), null);
});

Deno.test('a chapter shows its number once', () => {
  const chapter = (content: string) => `<a class="ns-learning-path__link" href="#">${content}</a>`;
  const link = read(chapter('<span>03</span><span>03 · Add a queue</span>')).querySelector('a')!;
  deepStrictEqual([...link.children].map((part) => part.textContent), ['3', 'Add a queue']);
  throws(() => read(chapter('<span>03</span>')), /Chapter 1 has no name/);
});
