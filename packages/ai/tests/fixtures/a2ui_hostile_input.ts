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
