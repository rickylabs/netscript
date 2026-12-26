/** Elemental documents that would give messages far larger than their source. */

import { assert, assertEquals } from '@std/assert';
import { createElementalInferenceFormat } from '../src/a2ui/elemental/mod.ts';
import { CATALOGS, errorOf, json } from './fixtures/a2ui_hostile_input.ts';

const ELEMENTAL = createElementalInferenceFormat(CATALOGS);
const REPEATED = 1_500;
const repeat = (write: (index: number) => string, separator = '') =>
  Array.from({ length: REPEATED }, (_, index) => write(index)).join(separator);

const field = (value: string) =>
  `<body><ui-text-field id="root" label="a" value="${value}" checks="{[${
    repeat(() => 'required()', ', ')
  }]}"/></body>`;

/** One long text, and many short places that each put it into a message. */
const LARGE: Readonly<Record<string, (text: string) => string>> = {
  'the ID of a surface with its data': (text) =>
    `<body id="${text}" update>${
      repeat((index) => `<script type="application/json" path="/a${index}">1</script>`)
    }</body>`,
  'the value of a field in its checks': (text) => field(text),
  'the path of a field in its checks': (text) => field(`{$/${text}}`),
};

for (const [name, write] of Object.entries(LARGE)) {
  Deno.test(`a document cannot repeat a long text through ${name}`, () => {
    ELEMENTAL.compile(write('abc'));
    const start = performance.now();
    const error = errorOf(() => ELEMENTAL.compile(write('a'.repeat(100_000))));
    const elapsed = performance.now() - start;
    assertEquals(error.code, 'A2UI_ELEMENTAL_EXPANSION_EXCEEDED');
    assert(elapsed < 2_000, `${elapsed.toFixed(0)} ms`);
  });
}

Deno.test('a document with many small elements passes', () => {
  const messages = ELEMENTAL.compile(
    `<body><ui-column id="root">${repeat(() => '<ui-divider/>')}</ui-column></body>`,
  );
  assertEquals(json(messages).split('"component":"Divider"').length, REPEATED + 1);
});
