/**
 * Runs the pinned upstream A2UI Express conformance cases.
 *
 * A case that NetScript declines is listed in {@link DECLINED} with its reason. The test also fails
 * when a declined case starts to agree with upstream, so the list cannot go stale.
 *
 * @module
 */

import { assert, assertEquals, assertStringIncludes, equal } from '@std/assert';
import { type AgentToRendererMessage, createA2uiSurfaceStore } from '../src/a2ui/mod.ts';
import {
  compileExpress,
  createExpressInferenceFormat,
  decompileToExpress,
  isA2uiExpressError,
  openA2uiStream,
} from '../src/a2ui/express/mod.ts';
import {
  type ConformanceError,
  EXPRESS_COMPILE_CASES,
  EXPRESS_DECOMPILE_CASES,
  EXPRESS_STREAM_CASES,
  loadConformanceCatalog,
} from './fixtures/a2ui-conformance/load.ts';

const DEFAULT_SURFACE_ID = 'default_surface';

/** Reasons for a deliberate difference from upstream. */
const REASON = {
  mixing: 'A surface may mix catalogs through `@catalogId`.',
  joining: 'An identifier or a path split over two lines is not joined.',
  noOpenTag: 'A block without an opening tag stays text.',
  atomic: 'A block is applied as a whole when its closing tag arrives.',
} as const;

const DECLINED: Readonly<Record<string, string>> = {
  test_compile_express_component_outside_pinned_surface_catalog_is_a_validation_error:
    REASON.mixing,
  test_compile_express_split_identifier_and_split_path_repaired: REASON.joining,
  test_express_stream_continue_keeps_the_messages_emitted_before_the_rejection: REASON.atomic,
  test_express_stream_continue_returns_an_error_part_for_a_block_still_open_at_the_end:
    REASON.atomic,
  test_express_stream_progressive_heal_followed_by_explicit_id_override: REASON.atomic,
  test_express_stream_statement_split_guards_raw_prefix_boundary: REASON.atomic,
  test_express_stream_unknown_component_raises_validation_error: REASON.atomic,
  test_express_stream_update_surface_heals_reassigned_custom_id_without_dropping_baseline:
    REASON.atomic,
};

function expectedCategory(error: ConformanceError): string {
  return error.category === 'ParseError' ? 'parse' : 'validation';
}

/** Runs a case, or proves that a declined case still differs. */
function check(name: string, run: () => void): void {
  Deno.test(name.replace(/^test_/, 'conformance: '), () => {
    const reason = Object.hasOwn(DECLINED, name) ? DECLINED[name] : undefined;
    if (reason === undefined) return run();
    let agrees = true;
    try {
      run();
    } catch {
      agrees = false;
    }
    assert(!agrees, `"${name}" now agrees with upstream. Remove it from DECLINED (${reason}).`);
  });
}

function assertFails(run: () => unknown, expected: ConformanceError): void {
  let result: unknown;
  try {
    result = run();
  } catch (error) {
    assert(isA2uiExpressError(error), `Expected an Express error, got ${error}`);
    // Upstream has two categories. Ours splits catalog failures from validation failures.
    const category = error.category === 'catalog' ? 'validation' : error.category;
    assertEquals(category, expectedCategory(expected), error.message);
    return;
  }
  throw new Error(`Expected a ${expected.category}, got ${JSON.stringify(result)}`);
}

function valueAt(value: unknown, pointer: string): unknown {
  let node = value;
  for (const segment of pointer.slice(1).split('/')) {
    node = (node as Record<string, unknown> | undefined)?.[segment];
  }
  return node;
}

/** Removes a value that the case only expects to exist. */
function withoutPath(value: unknown, pointer: string): unknown {
  const copy = structuredClone(value);
  const segments = pointer.slice(1).split('/');
  const last = segments.pop()!;
  const parent = segments.length === 0 ? copy : valueAt(copy, `/${segments.join('/')}`);
  delete (parent as Record<string, unknown>)[last];
  return copy;
}

/**
 * Removes two differences in notation that mean the same.
 *
 * NetScript numbers its calls `fc-1` instead of `call_1`. With several catalogs, it names the first
 * one on the surface and leaves it out below, where upstream names it on every component and call.
 */
function normalize(value: unknown, catalogs: readonly { readonly catalogId: string }[]): unknown {
  const first = catalogs.length > 1 ? catalogs[0]!.catalogId : undefined;
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (typeof node === 'string') return node.replace(/^fc-(\d+)$/, 'call_$1');
    if (node === null || typeof node !== 'object') return node;
    return Object.fromEntries(
      Object.entries(node)
        .filter(([key, entry]) => !(/^@?catalogId$/.test(key) && entry === first))
        .map(([key, entry]) => [key, visit(entry)]),
    );
  };
  return visit(value);
}

/** Applies messages to a store and returns the state of every surface. */
function surfaces(
  messages: readonly AgentToRendererMessage[],
  catalogNames: readonly string[],
): readonly unknown[] {
  const catalogs = catalogNames.map(loadConformanceCatalog);
  const store = createA2uiSurfaceStore({ catalogs });
  const result = store.processMessages(messages);
  assert(result.ok, JSON.stringify(result.errors));
  return snapshot(store);
}

function snapshot(store: ReturnType<typeof createA2uiSurfaceStore>): readonly unknown[] {
  return store.listSurfaces().map((id) => {
    const surface = store.getSurface(id)!;
    return { ...surface, components: Object.fromEntries(surface.components) };
  });
}

for (const testCase of EXPRESS_COMPILE_CASES) {
  check(testCase.name, () => {
    const catalogs = testCase.catalogs.map(loadConformanceCatalog);
    const compile = () =>
      compileExpress(testCase.input, catalogs, { defaultSurfaceId: DEFAULT_SURFACE_ID });
    if (testCase.expect_error) return assertFails(compile, testCase.expect_error);
    let actual: unknown = compile();
    for (const pointer of testCase.expect_present ?? []) {
      assert(valueAt(actual, pointer) !== undefined, `Nothing at ${pointer}`);
      actual = withoutPath(actual, pointer);
    }
    assertEquals(normalize(actual, catalogs), normalize(testCase.expect, catalogs));
  });
}

for (const testCase of EXPRESS_DECOMPILE_CASES) {
  check(testCase.name, () => {
    const catalogs = testCase.catalogs.map(loadConformanceCatalog);
    // The compiler numbers its calls `fc-1`, so the source of such a call needs no ID.
    const messages = JSON.parse(
      JSON.stringify(testCase.messages).replace(/"call_(\d+)"/g, '"fc-$1"'),
    ) as typeof testCase.messages;
    const decompile = () => decompileToExpress(messages, catalogs);
    if (testCase.expect_error) return assertFails(decompile, testCase.expect_error);
    const source = decompile();
    const recompiled = compileExpress(source, catalogs, { defaultSurfaceId: DEFAULT_SURFACE_ID });
    assertEquals(
      normalize(recompiled, catalogs),
      normalize(testCase.expect_recompiled ?? testCase.messages, catalogs),
      source,
    );
    for (const text of testCase.expect_contains ?? []) assertStringIncludes(source, text);
    for (const text of testCase.expect_absent ?? []) assert(!source.includes(text), source);
  });
}

for (const testCase of EXPRESS_STREAM_CASES) {
  const inputs = testCase.steps.map((step) => step.input);
  const chunkings: Readonly<Record<string, readonly string[]>> = {
    'upstream chunks': inputs,
    'single characters': [...inputs.join('')],
    'one chunk': [inputs.join('')],
  };
  const failure = testCase.expect_error ??
    testCase.steps.find((step) => step.expect_error)?.expect_error;
  const parts = [
    ...testCase.steps.flatMap((step) => step.expect ?? []),
    ...(testCase.expect_close as unknown as typeof testCase.steps[number]['expect'] ?? []),
  ];

  check(testCase.name, () => {
    const catalogs = testCase.catalogs.map(loadConformanceCatalog);
    for (const [label, chunks] of Object.entries(chunkings)) {
      const read = () => {
        const stream = openA2uiStream({
          format: createExpressInferenceFormat(catalogs, { defaultSurfaceId: DEFAULT_SURFACE_ID }),
          afterRejectedBlock: testCase.args?.after_rejected_block === 'continue'
            ? 'continue'
            : 'throw',
        });
        const out = [...chunks.flatMap((chunk) => stream.feed(chunk)), ...stream.close()];
        return { out, state: snapshot(stream.store) };
      };
      if (failure) {
        assertFails(read, failure);
        continue;
      }
      const { out, state } = read();
      const words = (text: string) => text.replace(/\s+/g, ' ').trim();
      assertEquals(
        words(out.map((part) => part.type === 'text' ? part.text : ' ').join('')),
        words(parts.map((part) => part.text ?? ' ').join(' ')),
        label,
      );
      assertEquals(
        out.filter((part) => part.type === 'error').length,
        parts.filter((part) => Object.hasOwn(part, 'error')).length,
        label,
      );
      assert(
        equal(state, surfaces(parts.flatMap((part) => part.a2ui ?? []), testCase.catalogs)),
        `${label}: ${JSON.stringify(state)}`,
      );
    }
  });
}
