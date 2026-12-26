/**
 * Names that Express uses for itself. A property or an argument of such a name keeps its meaning,
 * or the decompiler says that Express cannot write it.
 */

import { assert, assertEquals, assertThrows } from '@std/assert';
import type { A2uiCatalogDefinition, AgentToRendererMessage } from '../src/a2ui/mod.ts';
import {
  compileExpress,
  createDirectJsonInferenceFormat,
  decompileToExpress,
  ExpressValidationError,
} from '../src/a2ui/express/mod.ts';
import { withAbsentKeys } from './fixtures/a2ui_hostile_input.ts';

const ACME = 'https://acme.example/reserved';
const CATALOG: A2uiCatalogDefinition = {
  catalogId: ACME,
  components: {
    Field: { name: 'Field', checkable: true, properties: { value: { type: 'string' } } },
    Free: { name: 'Free', checkable: true },
  },
  functions: {
    matches: {
      name: 'matches',
      returnType: 'boolean',
      allowedCallers: 'both',
      requiredArgs: ['value'],
      argOrder: ['value', 'message'],
    },
    short: { name: 'short', returnType: 'boolean', argOrder: ['value', 'max'] },
    typed: {
      name: 'typed',
      returnType: 'boolean',
      argOrder: ['value', 'limit', 'note'],
      argTypes: { limit: 'number', note: 'any' },
    },
    noted: { name: 'noted', returnType: 'boolean', argOrder: ['value', 'note', 'message'] },
    open: { name: 'open', returnType: 'boolean' },
  },
};
const CATALOGS = [CATALOG];

const standardText = (name: string): string =>
  `${name[0]!.toUpperCase()}${name.slice(1)} check failed`;
const create = (component: Record<string, unknown>): readonly AgentToRendererMessage[] => [{
  version: '1.0',
  createSurface: {
    surfaceId: 's',
    catalogId: ACME,
    components: [{ id: 'root', component: 'Field', ...component }],
  },
}];
const check = (name: string, args: Record<string, unknown>, message = standardText(name)) =>
  create({ value: 'a', '@checks': [{ condition: { '@call': name, args }, message }] });
const checksOf = (source: string): unknown => {
  const [message] = compileExpress(`surface("s")\nroot = Field("a", ${source})`, CATALOGS);
  assert(message && 'createSurface' in message);
  return message.createSurface.components![0]!['@checks'];
};

const SOURCES: Readonly<Record<string, readonly [readonly AgentToRendererMessage[], string]>> = {
  'an argument "message" and the standard text': [
    check('matches', { value: 'b', message: 'c' }),
    '?matches(value="b", message="c")',
  ],
  'an argument "message" by position, and a text': [
    check('matches', { value: 'a', message: 'c' }, 'No match'),
    '?matches("c", "No match")',
  ],
  'an argument "message" by name, and a text': [
    check('matches', { value: 'b', message: 'c' }, 'No match'),
    '?matches("No match", value="b", message="c")',
  ],
  'a text behind an argument that is left out': [
    check('noted', { value: 'b', message: 'c' }, 'No match'),
    '?noted(_, "No match", value="b", message="c")',
  ],
  'a function without a list of arguments, which gets the value': [
    check('open', { value: 'a', max: 1 }),
    '?open(max=1)',
  ],
  'a function without a list of arguments, which does not get the value': [
    check('open', { max: 1 }),
    '?open(value=_, max=1)',
  ],
  'an empty text': [
    check('short', { value: 'b', max: 1 }, ''),
    '?short(value="b", max=1, message="")',
  ],
  'an argument that looks like the catalog of the check': [
    check('short', { value: 'a', max: { catalogId: 'b' } }),
    '?short(max={catalogId: "b"})',
  ],
};

for (const [name, [messages, written]] of Object.entries(SOURCES)) {
  Deno.test(`round trip of a check: ${name}`, () => {
    const source = decompileToExpress(messages, CATALOGS);
    assertEquals(source, `surface("s")\nroot = Field("a", ${written})`);
    assertEquals(decompileToExpress(withAbsentKeys(messages), CATALOGS), source);
    assertEquals(compileExpress(source, CATALOGS), messages);
  });
}

Deno.test('a declared argument "message" goes before the text of the check', () => {
  assertEquals(checksOf('?matches(message="a")'), [
    {
      condition: { '@call': 'matches', args: { value: 'a', message: 'a' } },
      message: 'Matches check failed',
    },
  ]);
  assertEquals(checksOf('?short(max=1, message="a")'), [
    { condition: { '@call': 'short', args: { value: 'a', max: 1 } }, message: 'a' },
  ]);
  // An argument that has its value by name leaves its place to the others.
  assertEquals(checksOf('?matches(message="b", "a")'), [
    { condition: { '@call': 'matches', args: { value: 'a', message: 'b' } }, message: 'a' },
  ]);
  assertEquals(checksOf('?short(1, "a", value="b")'), [
    { condition: { '@call': 'short', args: { max: 1, value: 'b' } }, message: 'a' },
  ]);
  // The last text is the message only where the argument at its place takes no text.
  assertEquals(checksOf('?typed("a")'), [
    { condition: { '@call': 'typed', args: { value: 'a' } }, message: 'a' },
  ]);
  assertEquals(checksOf('?typed(1, "a")'), [
    {
      condition: { '@call': 'typed', args: { value: 'a', limit: 1, note: 'a' } },
      message: 'Typed check failed',
    },
  ]);
  const error = assertThrows(() => checksOf('?short(max=1, message=2)'), ExpressValidationError);
  assertEquals(error.message, 'check "?short" "message" must be a string.');
});

Deno.test('a name that Express uses for itself is an error, not another meaning', () => {
  const direct = createDirectJsonInferenceFormat(CATALOGS);
  const free = (properties: Record<string, unknown>) =>
    create({ component: 'Free', ...properties });
  for (
    const messages of [
      free({ extensions: { a: 1 } }),
      free({ extensions: 'a' }),
      free({ checks: 'a' }),
      free({ checks: [] }),
      free({ checks: ['a'] }),
      free({ checks: [{ condition: { '@call': 'open' }, message: 'a', level: 1 }] }),
      free({ accessibility: 'a' }),
      free({ accessibility: {} }),
      free({ accessibility: { level: 1 } }),
      free({ accessibility: { label: 'a' }, '@accessibility': { label: 'b' } }),
      free({ catalogId: 1 }),
      check('open', { message: 'a' }),
    ]
  ) {
    // The messages are valid, and Direct JSON can write them.
    assertEquals(direct.compile(direct.decompile!(messages)), messages);
    const error = assertThrows(
      () => decompileToExpress(messages, CATALOGS),
      ExpressValidationError,
      undefined,
      JSON.stringify(messages),
    );
    assertEquals(error.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');
  }
});

Deno.test('an open component keeps ordinary properties next to an earlier envelope', () => {
  const properties = { metadata: 'a', message: 'b', path: { a: 1 } };
  const messages = create({ component: 'Free', ...properties });
  assertEquals(compileExpress(decompileToExpress(messages, CATALOGS), CATALOGS), messages);

  const rule = { condition: { '@call': 'open' }, message: 'a' };
  const earlier = create({
    component: 'Free',
    checks: [rule],
    accessibility: { label: 'a', live: 'polite' },
    metadata: { extensions: { a: 1 } },
  });
  assertEquals(
    compileExpress(decompileToExpress(earlier, CATALOGS), CATALOGS),
    create({
      component: 'Free',
      '@checks': [rule],
      '@accessibility': { label: 'a', live: 'polite' },
      '@metadata': { extensions: { a: 1 } },
    }),
  );
});

Deno.test('a gap past the last argument leaves nothing out', () => {
  assertEquals(checksOf('?short(_, "a", _)'), checksOf('?short(message="a")'));
  assertEquals(checksOf('?short(1, _, _)'), checksOf('?short(1)'));
  assertEquals(checksOf('?short, _, _'), checksOf('?short'));
  const error = assertThrows(() => checksOf('?short(1, _, 2)'), ExpressValidationError);
  assertEquals(error.code, 'A2UI_EXPRESS_TOO_MANY_ARGS');
});

Deno.test('Direct JSON writes no source that its compiler rejects', () => {
  const { compile, decompile } = createDirectJsonInferenceFormat(CATALOGS);
  const write = (value: unknown): readonly AgentToRendererMessage[] => [
    { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a', value } },
  ];
  const nested = (levels: number): unknown => {
    let value: unknown = 1;
    for (let level = 0; level < levels; level++) value = [value];
    return value;
  };
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assertEquals(compile(decompile!(write(nested(90)))), write(nested(90)));
  for (const value of [nested(150), nested(20_000), cycle, NaN, [-Infinity]]) {
    const error = assertThrows(() => decompile!(write(value)), ExpressValidationError);
    assertEquals(error.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');
  }
});
