/** Elemental blocks in a model response, whole and in pieces. */

import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  type A2uiStreamPart,
  isA2uiInferenceError,
  openA2uiInferenceStream,
} from '../src/a2ui/inference/mod.ts';
import { A2uiElementalError, createElementalInferenceFormat } from '../src/a2ui/elemental/mod.ts';

import { assertLinearTime, assertWritesOnlyItsLimits } from './fixtures/a2ui_hostile_input.ts';

const format = createElementalInferenceFormat();

Deno.test('closing tags inside a value or a comment cost no more than other text', () => {
  assertLinearTime(format, (tags) => `<body><ui-text id="root" text="${tags}" /></body>`);
  assertLinearTime(format, (tags) => `<body><!--${tags}--><ui-text id="root" text="a" /></body>`);
});

Deno.test('Elemental writes only what it can read', () => assertWritesOnlyItsLimits(format, 64));

const BLOCK = `<body id="s">
  <!-- a comment with </a2ui> and "one quote -->
  <script type="application/json">{"a": "</a2ui> <ui-text"}</script>
  <ui-column id='root'>
    <ui-text text="</a2ui> it's > <script> \\" />
    <ui-text text='say "</a2ui>"' />
  </ui-column>
</body>`;

/** Feeds a response in pieces and joins the prose that belongs together. */
function read(response: string, size: number): readonly A2uiStreamPart[] {
  const stream = openA2uiInferenceStream({ format });
  const parts: A2uiStreamPart[] = [];
  for (let start = 0; start < response.length; start += size) {
    parts.push(...stream.feed(response.slice(start, start + size)));
  }
  parts.push(...stream.close());
  return parts.reduce<A2uiStreamPart[]>((joined, part) => {
    const last = joined.at(-1);
    if (part.type === 'text' && last?.type === 'text') {
      joined[joined.length - 1] = { ...part, text: last.text + part.text };
    } else joined.push(part);
    return joined;
  }, []);
}

Deno.test('the result does not depend on the size of the chunks', () => {
  const response = `Here: <a2ui>${BLOCK}</a2ui> and\n<a2ui>\n${
    BLOCK.replace('id="s"', 'id="t"')
  }\n</a2ui> done.`;
  const whole = read(response, response.length);
  assertEquals(whole.map((part) => part.type), ['text', 'a2ui', 'text', 'a2ui', 'text']);
  for (const size of [1, 2, 3, 5, 7, 11, 64]) {
    assertEquals(
      read(response, size).filter((part) => part.type === 'a2ui'),
      whole.filter((part) => part.type === 'a2ui'),
      `chunks of ${size}`,
    );
  }
});

Deno.test('nothing of a block is applied before its end', () => {
  const stream = openA2uiInferenceStream({ format });
  assertEquals(stream.feed(`<a2ui>${BLOCK}`), []);
  assertEquals(stream.store.listSurfaces(), []);
  assertEquals(stream.feed('</a2ui>').length, 1);
  assertEquals(stream.store.listSurfaces(), ['s']);
});

Deno.test('a rejected block leaves the store alone, and the next one is read', () => {
  const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
  const parts = stream.feed(
    `<a2ui><body id="a"><ui-text id="root" text="A" /><script>steal()</script></body></a2ui>` +
      `<a2ui><ui-text id=it's /></a2ui><a2ui><ui-text id="x" </a2ui>` +
      `<a2ui><body id="b"><ui-text id="root" text="B" /></body></a2ui>`,
  );
  assertEquals(parts.map((part) => part.type), ['error', 'error', 'error', 'a2ui']);
  assertEquals(
    parts.flatMap((part) => part.type === 'error' ? [part.error.code] : []),
    ['A2UI_ELEMENTAL_SCRIPT', 'A2UI_ELEMENTAL_ATTRIBUTE', 'A2UI_ELEMENTAL_UNCLOSED'],
  );
  assertEquals(stream.store.listSurfaces(), ['b']);
});

Deno.test('a response that ends inside a block is truncated', () => {
  for (
    const end of ['<body', '<body id="s">', '<body id="s"><script type="application/json">{', BLOCK]
  ) {
    const stream = openA2uiInferenceStream({ format });
    stream.feed(`<a2ui>${end}`);
    const error = assertThrows(() => stream.close());
    assert(isA2uiInferenceError(error, 'parse'));
    assertEquals([error.code, error.truncated], ['A2UI_STREAM_TRUNCATED', true]);
    assertEquals(stream.store.listSurfaces(), []);
  }
});

Deno.test('a response without tags', async (t) => {
  const open = () => openA2uiInferenceStream({ format, wrapped: false });
  await t.step('is read as a whole, also inside a code fence', () => {
    const stream = open();
    stream.feed(`\`\`\`html\n${BLOCK}\n\`\`\``);
    assertEquals(stream.close().map((part) => part.type), ['a2ui']);
  });
  await t.step('is truncated at every place before its last element ends', () => {
    for (let length = 1; length < BLOCK.length; length++) {
      const stream = open();
      stream.feed(BLOCK.slice(0, length));
      const error = assertThrows(() => stream.close());
      assert(isA2uiInferenceError(error));
      assertEquals(error.truncated, true, BLOCK.slice(0, length));
    }
  });
  await t.step('keeps the error of a complete but invalid document', () => {
    const stream = open();
    stream.feed('<body id="s"><div></div></body>');
    const error = assertThrows(() => stream.close(), A2uiElementalError);
    assertEquals([error.code, error.truncated], ['A2UI_ELEMENTAL_UNKNOWN_ELEMENT', false]);
  });
});
