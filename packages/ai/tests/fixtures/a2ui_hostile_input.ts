/** Hostile input that several tests send through the A2UI formats. */

import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  type A2uiCatalogDefinition,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
} from '../../src/a2ui/mod.ts';
import {
  A2uiInferenceError,
  type A2uiInferenceFormat,
  openA2uiInferenceStream,
} from '../../src/a2ui/inference/mod.ts';

export const BASIC: string = BASIC_CATALOG_DEFINITION.catalogId;
export const CATALOGS: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION];
export const RESERVED_IDS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

export const surface = (
  ...components: readonly Record<string, unknown>[]
): Readonly<Record<string, unknown>> => ({
  version: '1.0',
  createSurface: { surfaceId: 's', catalogId: BASIC, components: components },
});
export const asMessages = (...messages: readonly unknown[]): readonly AgentToRendererMessage[] =>
  messages as readonly AgentToRendererMessage[];

export function errorOf(run: () => unknown): A2uiInferenceError {
  return assertThrows(run, A2uiInferenceError);
}

const CALL = { '@call': 'openUrl', args: { url: 'https://acme.example' } };
/** What a child list must not hold. */
export const CHILD_LISTS: Readonly<Record<string, unknown>> = {
  'a template whose component is a call': { path: '/items', componentId: CALL },
  'a template with a key of its own': { path: '/items', componentId: 'item', extra: 'x' },
  'a template with a call beside it': { path: '/items', componentId: 'item', extra: CALL },
  'a template with an unknown "@" key': { path: '/items', componentId: 'item', '@evil': 'x' },
  'a template without a component': { path: '/items' },
  'a template without a path': { componentId: 'item' },
  'a list with a call': ['item', CALL],
  'a list with a number': ['item', 1],
  'a call': CALL,
  'a binding': { '@path': '/items' },
  'a text': 'item',
};

export function nest(depth: number, wrap: (inner: unknown) => unknown): unknown {
  let value: unknown = 1;
  for (let level = 0; level < depth; level++) value = wrap(value);
  return value;
}

/** One text that looks like a secret, one that is only private, and one that is a valid name. */
export const PRIVATE = {
  secret: 'sk-proj-0123456789abcdefghijABCDEFGHIJ',
  text: 'Ada 4711, private',
  name: 'AKIA0123456789ABCDEF',
};

export const json = (value: unknown): string => JSON.stringify(value);

/** Checks that a rejected block names the place of the mistake and none of the private texts. */
export function assertNamesThePlace(
  format: A2uiInferenceFormat,
  write: (value: string) => string,
  codes: readonly string[] = [],
): void {
  for (const [kind, value] of Object.entries(PRIVATE)) {
    const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
    const parts = [...stream.feed(`<a2ui>${write(value)}</a2ui>`), ...stream.close()];
    const errors = parts.flatMap((part) => part.type === 'error' ? [part.error] : []);
    assertEquals(errors.length, 1, `${kind}: the block has to be rejected`);
    const { code } = errors[0]!;
    assert(codes.length === 0 || codes.includes(code), `${kind}: ${code}`);
    const message = errors[0]!.message.toLowerCase();
    assert(!message.includes(value.toLowerCase()), `${kind}: ${errors[0]!.message}`);
    assert(!message.includes(value.slice(3, 9).toLowerCase()), `${kind}: ${errors[0]!.message}`);
  }
}

/** Values that `JSON.stringify` drops, turns into another one, or cannot write. */
const NON_JSON: Readonly<Record<string, unknown>> = {
  'NaN': NaN,
  'an endless number': -Infinity,
  'a bigint': 1n,
  'a function': () => 1,
  'a symbol': Symbol('a'),
  'a list with undefined': ['a', undefined],
  'a list with a gap': Array(2),
  'a date': new Date(0),
  'a map of the language': new Map([['a', 1]]),
  'an object with toJSON': { toJSON: () => 'a' },
};

/** Checks that a format says what it cannot write, for a decompiled source and a prompt example. */
export function assertWritesOnlyItsLimits(format: A2uiInferenceFormat): void {
  const update = (value: unknown, path = '/a') =>
    asMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } });
  const deep = (levels: number) => nest(levels, (inner) => ({ a: inner }));
  const create = (dataModel: unknown) =>
    asMessages({
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: BASIC,
        components: [{ id: 'root', component: 'Text', text: 'a' }],
        dataModel,
      },
    });
  const rejected: (readonly [string, readonly AgentToRendererMessage[]])[] = [
    ...Object.entries(NON_JSON).flatMap(([name, value]) =>
      [update(value), update({ b: [value] }), create({ b: value })]
        .map((messages) => [name, messages] as const)
    ),
    ['data of 100 levels below a path', update(deep(100))],
    ['a path of 101 levels', update(1, '/a'.repeat(101))],
  ];
  for (const [name, messages] of rejected) {
    for (
      const run of [
        format.decompile!,
        (example: typeof messages) => format.promptSnippet([example]),
      ]
    ) {
      const { code } = errorOf(() => run(messages));
      assert(code.endsWith('UNREPRESENTABLE'), `${name}: ${code}`);
    }
  }
  // A key without a value is the same as no key, and data may hold the keys of a binding.
  const same = (messages: readonly AgentToRendererMessage[]) =>
    assertEquals(format.compile(format.decompile!(messages)), messages);
  assertEquals(format.compile(format.decompile!(update({ b: undefined }))), update({}));
  same(update(deep(50)));
  for (const data of [{ '@path': '/x' }, { '@call': 'now' }]) {
    same(create(data));
    same(update(data, '/'));
    same(update(data));
  }
}

/** Checks that the time for a block grows with its length when closing tags stand inside a text. */
export function assertLinearTime(
  format: A2uiInferenceFormat,
  write: (text: string) => string,
): void {
  const timeOf = (count: number): number => {
    const response = `<a2ui>${write('</a2ui>'.repeat(count))}</a2ui>`;
    const stream = openA2uiInferenceStream({ format });
    const start = performance.now();
    let types: readonly string[] = [];
    for (let at = 0; at < response.length; at += 7) {
      types = [...types, ...stream.feed(response.slice(at, at + 7)).map(({ type }) => type)];
    }
    const elapsed = performance.now() - start;
    assertEquals([...types, ...stream.close()], ['a2ui']);
    return elapsed;
  };
  timeOf(4_000);
  const short = Math.min(...[1, 2, 3].map(() => timeOf(4_000)));
  const long = Math.min(...[1, 2, 3].map(() => timeOf(32_000)));
  assert(long < Math.max(short, 10) * 24, `${short.toFixed(1)} ms, then ${long.toFixed(1)} ms`);
}
