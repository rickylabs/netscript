/** Express programs that cost far more to compile, or give far more, than their source is long. */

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
      for (const lines of [write(count), write(count).toReversed()]) {
        assertEquals(rejectionOf(lines).code, 'A2UI_EXPRESS_DEPTH_EXCEEDED');
      }
    });
  }

  Deno.test(`a chain of 40 variables with ${name} passes in any order`, () => {
    EXPRESS.compile(write(40).join('\n'));
    EXPRESS.compile(write(40).toReversed().join('\n'));
  });
}

/** Texts that wrap a value in many levels, so that few lines nest deep. */
const WRAPPED: Readonly<Record<string, (name: string) => string>> = {
  'lists': (name) => `${'['.repeat(60)}${name}${']'.repeat(60)}`,
  'maps': (name) => `${'{ "a": '.repeat(60)}${name}${' }'.repeat(60)}`,
  'calls': (name) => `${'required('.repeat(60)}${name}${')'.repeat(60)}`,
};

for (const [name, wrap] of Object.entries(WRAPPED)) {
  Deno.test(`a few lines that nest ${name} in each other are an error of the block`, () => {
    for (const count of [5, 10, 38, 400]) {
      const lines = ['v0 = 1', ...chain(count, wrap)];
      for (const use of [`$/a = v${count}`, `w = v${count}`]) {
        const program = [...lines, use, 'root = Text("a")'];
        for (const ordered of [program, program.toReversed()]) {
          assertEquals(rejectionOf(ordered).code, 'A2UI_EXPRESS_DEPTH_EXCEEDED');
        }
      }
    }
  });
}

Deno.test('the depth of a program does not depend on the order of its lines', () => {
  const codeOf = (lines: readonly string[]): string | undefined => {
    try {
      EXPRESS.compile(lines.join('\n'));
      return undefined;
    } catch (error) {
      return (error as A2uiInferenceError).code;
    }
  };
  const program = (count: number) => [
    'v0 = "a"',
    ...chain(count, (name) => name),
    `root = Text(v${count})`,
  ];
  let passed = 0;
  for (let count = 240; count < 270; count++) {
    const lines = program(count);
    const codes = [lines, lines.toReversed(), [...lines.slice(100), ...lines.slice(0, 100)]]
      .map(codeOf);
    assertEquals(new Set(codes).size, 1, `${count}: ${codes}`);
    if (codes[0] === undefined) passed++;
  }
  assert(passed > 0 && passed < 30, `${passed}`);
});

Deno.test('a chain of names for a component is an error of the block in any order', () => {
  const write = (count: number) => [
    'v0 = [Text("a")]',
    ...chain(count, (name) => name),
    `root = Column(v${count})`,
  ];
  for (const lines of [write(15_000), write(15_000).toReversed()]) {
    assertEquals(rejectionOf(lines).code, 'A2UI_EXPRESS_DEPTH_EXCEEDED');
  }
  for (const lines of [write(100), write(100).toReversed()]) EXPRESS.compile(lines.join('\n'));
});

Deno.test('data cannot use a value with a component, before or after a property uses it', () => {
  const lines = ['v = [Text("a")]', 'root = Column(v)', '$/x = v'];
  for (const [first, second, third] of [[0, 1, 2], [0, 2, 1], [2, 1, 0]] as const) {
    const error = rejectionOf([lines[first]!, lines[second]!, lines[third]!]);
    assertEquals(error.code, 'A2UI_EXPRESS_MISPLACED_COMPONENT');
  }
});

// --- Size ----------------------------------------------------------------------------------------

const REPEATED = 1_500;
const repeat = (write: (index: number) => string, separator = ', ') =>
  Array.from({ length: REPEATED }, (_, index) => write(index)).join(separator);

/** One long text, and many short places that each put it into a message. */
const LARGE: Readonly<Record<string, (text: string) => readonly string[]>> = {
  'the ID of a surface with its data': (text) => [
    `surface("${text}", update=true)`,
    repeat((index) => `$/a${index} = 1`, '\n'),
  ],
  'the ID of a surface with its deletion': (text) => [
    `surface("${text}")`,
    repeat(() => 'deleteSurface()', '\n'),
  ],
  'the ID of a component in a child list': (text) => [
    `a = Text("a", id="${text}")`,
    `root = Column([${repeat(() => 'a')}])`,
  ],
  'the ID of a component in the data': (text) => [
    `a = Text("a", id="${text}")`,
    `$/x = [${repeat(() => 'a')}]`,
    'root = Column([a])',
  ],
  'the ID of a component in templates': (text) => [
    `a = Text("a", id="${text}")`,
    repeat((index) => `t${index} = Column(Template(a, $/a))`, '\n'),
    'root = Text("a")',
  ],
  'the ID of a parent': (text) => [
    `a = Column([${repeat(() => 'Text("a")')}], id="${text}")`,
    'root = Column([a])',
  ],
  'the name of a parent': (text) => [
    `${text} = Column([${repeat(() => 'Text("a")')}])`,
    `root = Column([${text}])`,
  ],
  'a key around components': (text) => [
    `a = [{ "${text}": [${repeat(() => 'Text("a")')}] }]`,
    'root = Text("a")',
  ],
  'the value of a field in its checks': (text) => [
    `root = TextField("a", "${text}", ${repeat(() => '?required')})`,
  ],
  'the path of a field in its checks': (text) => [
    `root = TextField("a", $/${text}, ${repeat(() => '?required')})`,
  ],
  'a variable in calls': (text) => [`a = "${text}"`, repeat(() => 'required(a)', '\n')],
};

for (const [name, write] of Object.entries(LARGE)) {
  Deno.test(`a block cannot repeat a long text through ${name}`, () => {
    EXPRESS.compile(write('abc').join('\n'));
    const error = rejectionOf(write('a'.repeat(20_000)));
    assertEquals(error.code, 'A2UI_EXPRESS_EXPANSION_EXCEEDED');
  });
}

Deno.test('a large page with generated IDs and the catalog of each component passes', () => {
  const catalogs = [...CATALOGS, {
    catalogId: 'https://acme.example/a-second-catalog',
    components: { Note: { name: 'Note', properties: { text: { type: 'string' as const } } } },
  }];
  const card = 'Card(Column([Row([Icon("star"), Text("a")]), Row([Text($/b), Divider()])]))';
  const source = `surface("s", update=true)\nlist = Column([${repeat(() => card)}])`;
  const messages = createExpressInferenceFormat(catalogs).compile(source);
  assertEquals(json(messages).split('"component":"Divider"').length, REPEATED + 1);
});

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
