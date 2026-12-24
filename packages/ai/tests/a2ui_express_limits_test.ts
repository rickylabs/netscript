/** Express programs whose variables cost far more to compile than their source is long. */

import { assert, assertEquals } from '@std/assert';
import { createExpressInferenceFormat } from '../src/a2ui/express/mod.ts';
import type { A2uiInferenceError } from '../src/a2ui/inference/mod.ts';
import { CATALOGS, errorOf, json } from './fixtures/a2ui_hostile_input.ts';

const EXPRESS = createExpressInferenceFormat(CATALOGS);

/** Writes `count` variables, each from the one before it. */
function chain(count: number, write: (previous: string) => string): readonly string[] {
  return Array.from({ length: count }, (_, index) => `v${index + 1} = ${write(`v${index}`)}`);
}

function rejectionOf(lines: readonly string[]): A2uiInferenceError {
  const start = performance.now();
  const error = errorOf(() => EXPRESS.compile(lines.join('\n')));
  const elapsed = performance.now() - start;
  assert(elapsed < 2_000, `${elapsed.toFixed(0)} ms`);
  return error;
}

const DOUBLED: Readonly<Record<string, readonly string[]>> = {
  'lists': ['v0 = 1', ...chain(40, (name) => `[${name}, ${name}]`)],
  'maps': ['v0 = 1', ...chain(40, (name) => `{ "a": ${name}, "b": ${name} }`)],
  'lists in reverse order': ['v0 = 1', ...chain(40, (name) => `[${name}, ${name}]`)].reverse(),
  'one long text': [
    `v0 = ${json('a'.repeat(20_000))}`,
    `v1 = [${Array.from({ length: 20_000 }, () => 'v0').join(', ')}]`,
  ],
};

for (const [name, lines] of Object.entries(DOUBLED)) {
  Deno.test(`variables that repeat ${name} stop at a limit`, () => {
    for (const use of ['root = Text("a")', '$/a = v1\nroot = Text("a")']) {
      assertEquals(rejectionOf([...lines, use]).code, 'A2UI_EXPRESS_EXPANSION_EXCEEDED');
    }
  });
}

const DEEP: Readonly<Record<string, (count: number) => readonly string[]>> = {
  'values': (count) => ['v0 = "a"', ...chain(count, (name) => name), `root = Text(v${count})`],
  'components': (count) => [
    'v0 = [Text("a")]',
    ...chain(count, (name) => `[Column(${name})]`),
    `root = Column(v${count})`,
  ],
  'extensions': (count) => [
    'v0 = "a"',
    ...chain(count, (name) => name),
    `root = Text("a", extensions={ "acme": v${count} })`,
  ],
};

for (const [name, write] of Object.entries(DEEP)) {
  for (const count of [400, 4_000]) {
    Deno.test(`a chain of ${count} variables with ${name} is an error of the block`, () => {
      assertEquals(rejectionOf(write(count).toReversed()).code, 'A2UI_EXPRESS_DEPTH_EXCEEDED');
    });
  }

  Deno.test(`a chain of 40 variables with ${name} passes in any order`, () => {
    EXPRESS.compile(write(40).join('\n'));
    EXPRESS.compile(write(40).toReversed().join('\n'));
  });
}

Deno.test('a large program that uses its variables once or a few times passes', () => {
  const rows = Array.from({ length: 5_000 }, (_, id) => `{ "id": ${id}, "name": "Row ${id}" }`);
  const messages = EXPRESS.compile(
    `rows = [${rows.join(', ')}]\n$/a = rows\n$/b = rows\n$/c = rows\nroot = Text("a")`,
  );
  assertEquals(json(messages).split('Row 4999').length, 4);
});

Deno.test('the surfaces of a block share one limit for the data that variables repeat', () => {
  const surfaces = Array.from(
    { length: 300 },
    (_, id) =>
      [
        `surface("s${id}")`,
        'v0 = 1',
        ...chain(10, (name) => `[${name}, ${name}]`),
        'root = Text("a")',
      ].join('\n'),
  );
  EXPRESS.compile(surfaces[0]!);
  assertEquals(rejectionOf(surfaces).code, 'A2UI_EXPRESS_EXPANSION_EXCEEDED');
});

Deno.test('the time for data statements grows with their number', () => {
  const timeOf = (count: number) => {
    const lines = Array.from({ length: count }, (_, id) => `$/key${id} = ${id}`);
    const source = [...lines, 'root = Text("a")'].join('\n');
    const start = performance.now();
    const messages = EXPRESS.compile(source);
    const elapsed = performance.now() - start;
    assert(json(messages).includes(`"key${count - 1}":${count - 1}`));
    return elapsed;
  };
  timeOf(1_000);
  const short = Math.min(...[1, 2, 3].map(() => timeOf(1_000)));
  const long = Math.min(...[1, 2, 3].map(() => timeOf(8_000)));
  assert(long < Math.max(short, 5) * 24, `${short.toFixed(1)} ms, then ${long.toFixed(1)} ms`);
});

Deno.test('a later data statement changes no value that another statement wrote', () => {
  const messages = EXPRESS.compile(
    'user = { "name": "Ada", "tags": ["a"] }\n$/a = user\n$/b = user\n$/b/name = "Grace"\n' +
      '$/b/tags/1 = "b"\n$/a/tags/0 = "c"\nroot = Text("a")',
  );
  assert(
    json(messages).includes(
      '"dataModel":{"a":{"name":"Ada","tags":["c"]},"b":{"name":"Grace","tags":["a","b"]}}',
    ),
  );
});
