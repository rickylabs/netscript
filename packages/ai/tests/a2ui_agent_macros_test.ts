/** Macros in an agent loop: what the model sees, what the client gets, and what stays here. */

import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { createAgentLoop } from '../agent.ts';
import type { AgentLoopInput } from '../agent.ts';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiSurfaceStore,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import {
  type A2uiMacroRunContext,
  type A2uiOutputOptions,
  withA2uiOutput,
} from '../src/a2ui/agent/mod.ts';
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
} from '../src/a2ui/express/mod.ts';
import type { A2uiInferenceError, A2uiInferenceFormat } from '../src/a2ui/inference/mod.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  a2uiActionParam,
  a2uiDynamicString,
  type A2uiMacroExpanderOptions,
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  type eventAction,
  macroParamsObject,
} from '../src/a2ui/macros/mod.ts';
import type { A2uiMessageChunk, AgentChunk } from '../src/contracts/chunk.ts';
import { createFakeChatModelProvider } from '../src/testing/mod.ts';

const SECRET = 'sk-proj-0123456789abcdefghijABCDEFGHIJ';
const PRIVATE = 'iban-of-the-customer';
const PRINCIPAL = { id: 'u1', roles: ['clerk'] };
const INPUT: AgentLoopInput = { model: 'm', messages: [{ role: 'user', content: 'Show it.' }] };

/** Shows one value that the model must not read and one that it may. */
const AccountCard = defineA2uiMacro({
  name: 'AccountCard',
  description: 'The account of the customer.',
  params: macroParamsObject({ title: a2uiDynamicString() }),
  authorize: (_args, { principal }) => principal.roles?.includes('clerk') ?? false,
  expand: ({ title }, ctx) => {
    ctx.setData('/iban', PRIVATE);
    ctx.setData('/city', 'Basel', { visibility: 'model-visible' });
    return basicComponents.column({
      children: [
        basicComponents.text({ text: title }),
        basicComponents.text({ text: dataPath('/iban') }),
      ],
    });
  },
});

const OpenButton = defineA2uiMacro({
  name: 'OpenButton',
  description: 'Opens something.',
  params: macroParamsObject({ onOpen: a2uiActionParam() }),
  authorize: () => true,
  expand: ({ onOpen }) =>
    basicComponents.button({
      child: basicComponents.text({ text: 'Open' }),
      action: onOpen as ReturnType<typeof eventAction>,
    }),
});

const BrokenCard = defineA2uiMacro({
  name: 'BrokenCard',
  description: 'Fails.',
  params: macroParamsObject({ title: a2uiDynamicString() }),
  authorize: () => true,
  expand: () => {
    throw new Error(`SELECT failed for ${PRIVATE}`);
  },
});

interface Setup extends Partial<A2uiOutputOptions> {
  readonly expander?: Partial<A2uiMacroExpanderOptions>;
  readonly context?: () => A2uiMacroRunContext | undefined;
}

/** Runs one answer of the model and returns what the client and the server see. */
async function answer(text: string, setup: Setup = {}) {
  const provider = createFakeChatModelProvider('test', [[{ type: 'text', delta: text }]]);
  const surfaces: A2uiSurfaceStore = setup.surfaces ?? createA2uiSurfaceStore();
  const rejected: A2uiInferenceError[] = [];
  const { expander, context = () => ({ principal: PRINCIPAL }), ...options } = setup;
  const loop = withA2uiOutput(createAgentLoop({ modelProvider: provider }), {
    catalogs: [BASIC_CATALOG_DEFINITION],
    format: createExpressInferenceFormat,
    capabilities: { '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] } },
    surfaces,
    macros: {
      expander: createA2uiMacroExpander({
        macros: [AccountCard, OpenButton, BrokenCard],
        // Without a cache, the expander knows only what the wrapper tells it.
        maxTrackedSurfaces: 0,
        ...expander,
      }),
      context,
    },
    onRejectedBlock: (error) => rejected.push(error),
    ...options,
  });
  const chunks: AgentChunk[] = await Array.fromAsync(loop.run(INPUT));
  return {
    chunks,
    surfaces,
    rejected,
    system: provider.requests[0]?.system ?? '',
    messages: chunks.filter((chunk): chunk is A2uiMessageChunk => chunk.type === 'a2ui-message'),
    codes: chunks.flatMap((chunk) =>
      chunk.type === 'a2ui-stream-status' && chunk.error ? [chunk.error.code] : []
    ),
  };
}

Deno.test('the server expands a macro and marks the private paths', async () => {
  const { chunks, messages, surfaces, system, codes } = await answer(
    '<a2ui>surface("s")\nroot = AccountCard("Account")</a2ui>',
  );
  assertEquals(codes, []);
  assertStringIncludes(system, 'AccountCard(title: string$');
  assertEquals(
    messages.map(({ hostOnlyPaths, modelVisiblePaths }) => [
      hostOnlyPaths,
      modelVisiblePaths,
    ]),
    [[['/iban'], ['/city']]],
  );
  assertEquals(surfaces.getSurface('s')?.dataModel, { iban: PRIVATE, city: 'Basel' });
  assertEquals(surfaces.getSurface('s')?.sendDataModel, false);
  // The macro itself reaches neither the client nor the store.
  assertEquals(JSON.stringify(messages).includes(A2UI_MACRO_SIDECAR_CATALOG_ID), false);
  assertEquals(JSON.stringify(messages).includes('AccountCard'), false);
  // The transcript, which the model reads next, has the source and not the value.
  const transcript = JSON.stringify(chunks.filter(({ type }) => type === 'message'));
  assertStringIncludes(transcript, 'AccountCard');
  assertEquals(transcript.includes(PRIVATE), false);
});

Deno.test('a later block of the run cannot send a private value away', async () => {
  const created = '<a2ui>surface("s")\nroot = AccountCard("Account")</a2ui>';
  for (
    const leak of [
      'root = Button(Text("Go"), Event("go", {iban: $/iban}))',
      'root = Button(Text("Go"), Event("go", {all: $/}))',
      'root = OpenButton(Event("go", {iban: $/iban}))',
      'root = Text(formatString("${/iban}"))\nb = Button(Text("Go"), Event("go", {x: $/iban}))',
    ]
  ) {
    const { messages, codes } = await answer(
      `${created}<a2ui>surface("s", update=true)\n${leak}</a2ui>`,
    );
    assertEquals(messages.length, 1, leak);
    assertEquals(codes, ['A2UI_MACRO_HOST_ONLY_ACTION_LEAK'], leak);
  }
  // The same action without the value is fine, so the rejection has to come from the path.
  const harmless = await answer(
    `${created}<a2ui>surface("s", update=true)\nroot = OpenButton(Event("go", {city: $/city}))</a2ui>`,
  );
  assertEquals(harmless.codes, []);
  assertEquals(harmless.messages.map(({ surfaceId }) => surfaceId), ['s', 's']);
});

Deno.test('a private value cannot follow an earlier action of the run', async () => {
  const { messages, codes } = await answer(
    '<a2ui>surface("s")\nroot = Button(Text("Go"), Event("go", {iban: $/iban}))</a2ui>' +
      '<a2ui>surface("s", update=true)\nextra = AccountCard("Account")\nroot = Column([extra])</a2ui>',
  );
  assertEquals(messages.length, 1);
  assertEquals(codes, ['A2UI_MACRO_HOST_ONLY_ACTION_LEAK']);
});

Deno.test('a surface of an earlier run needs the knowledge of the application', async () => {
  const update = '<a2ui>surface("s", update=true)\nroot = AccountCard("Again")</a2ui>';
  const earlier = (): A2uiSurfaceStore => {
    const store = createA2uiSurfaceStore();
    store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'Before' }],
      },
    });
    return store;
  };
  const components = [{ id: 'root', component: 'Text', text: 'Before' }];
  const known = { catalogId: A2UI_BASIC_CATALOG_ID, visibilityPaths: {}, components };
  for (
    const [entry, isAccepted] of [
      [undefined, false],
      // The store has the surface, so this entry is wrong and proves nothing.
      [{ exists: false }, false],
      [{ ...known }, false],
      [{ ...known, sendDataModel: false }, true],
    ] as const
  ) {
    const { messages, codes } = await answer(update, {
      surfaces: earlier(),
      context: () => ({
        principal: PRINCIPAL,
        ...(entry ? { knownSurfaces: { s: entry } } : {}),
      }),
    });
    assertEquals(messages.length > 0, isAccepted, JSON.stringify(entry));
    assertEquals(codes, isAccepted ? [] : ['A2UI_MACRO_UNVERIFIED_SURFACE_LOCK']);
  }
});

Deno.test('a surface can be deleted and created again', async () => {
  const json = (messages: readonly unknown[]) => `<a2ui>${JSON.stringify(messages)}</a2ui>`;
  const create = {
    version: '1.0',
    createSurface: {
      surfaceId: 's',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{
        id: 'root',
        component: 'AccountCard',
        '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
        title: 'Account',
      }],
    },
  };
  const { messages, codes } = await answer(
    json([create]) + json([{ version: '1.0', deleteSurface: { surfaceId: 's' } }]) + json([create]),
    { format: createDirectJsonInferenceFormat },
  );
  assertEquals(codes, []);
  assertEquals(messages.length, 3);
});

Deno.test('the error of a macro stays on the server', async () => {
  const { chunks, messages, rejected, codes } = await answer(
    'A <a2ui>surface("s")\nroot = BrokenCard("x")</a2ui> B',
  );
  assertEquals(messages, []);
  assertEquals(codes, ['A2UI_MACRO_EXECUTION_FAILED']);
  assertEquals(JSON.stringify(chunks).includes(PRIVATE), false);
  assert(Deno.inspect(rejected[0], { depth: 8 }).includes(PRIVATE));
});

Deno.test('a macro runs only for the caller it allows', async () => {
  const source = '<a2ui>surface("s")\nroot = AccountCard("Account")</a2ui>';
  const denied = await answer(source, { context: () => ({ principal: { id: 'u2' } }) });
  assertEquals(denied.messages, []);
  assertEquals(denied.codes, ['A2UI_MACRO_UNAUTHORIZED']);

  for (const context of [() => undefined, () => ({ principal: { id: '' } })]) {
    const { chunks, system } = await answer(source, { context });
    assertEquals(chunks.map(({ type }) => type), ['error', 'done']);
    assertEquals(system, '');
  }
});

/** A plain object that does not check what it compiles. */
function rawFormat(messages: readonly AgentToRendererMessage[]) {
  return (catalogs: readonly A2uiCatalogDefinition[]): A2uiInferenceFormat => ({
    name: 'acme-raw',
    catalogs,
    promptSnippet: () => 'Write it.',
    compile: () => messages,
  });
}

Deno.test('a format without checks cannot reach a hidden component or a macro argument', async () => {
  const seen: unknown[] = [];
  const Note = defineA2uiMacro({
    name: 'Note',
    description: 'A note.',
    params: macroParamsObject({ text: a2uiDynamicString() }),
    authorize: (args) => {
      seen.push(args);
      return true;
    },
    expand: ({ text }) => basicComponents.text({ text }),
  });
  const macro = { id: 'root', component: 'Note', '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID };
  const cases: readonly [Record<string, unknown>, string][] = [
    [
      { id: 'root', component: 'Image', url: 'https://example.com/a.png' },
      'A2UI_UNKNOWN_COMPONENT',
    ],
    [{ ...macro, text: SECRET }, 'A2UI_SECRET'],
    [{ ...macro, text: 'ok', extra: 'x' }, 'A2UI_UNKNOWN_PROPERTY'],
    [{ ...macro, text: { '@call': 'steal', args: {} } }, 'A2UI_UNKNOWN_FUNCTION'],
    [{ ...macro, text: 'ok' }, ''],
  ];
  for (const [component, code] of cases) {
    seen.length = 0;
    const { codes, surfaces } = await answer('<a2ui>x</a2ui>', {
      expander: { macros: [Note], passthroughComponents: ['Text', 'Column'] },
      format: rawFormat([{
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [component as { id: string; component: string }],
        },
      }]),
    });
    assertEquals(codes, code ? [code] : [], JSON.stringify(component));
    assertEquals(seen, code ? [] : [{ text: 'ok' }]);
    assertEquals(surfaces.listSurfaces(), code ? [] : ['s']);
  }
});

Deno.test('a macro output outside the base catalogs is rejected', async () => {
  const Foreign = defineA2uiMacro({
    name: 'Foreign',
    description: 'Returns a component that no catalog has.',
    params: macroParamsObject({ title: a2uiDynamicString() }),
    authorize: () => true,
    expand: () => ({ ...basicComponents.text({ text: 'x' }), component: 'Script' }),
  });
  const { messages, codes } = await answer('<a2ui>surface("s")\nroot = Foreign("x")</a2ui>', {
    expander: { macros: [Foreign] },
  });
  assertEquals(messages, []);
  assertEquals(codes, ['A2UI_MACRO_OUTPUT_VALIDATION_FAILED']);
});

Deno.test('macros need every base catalog, in the options and in the renderer', async () => {
  const charts = { catalogId: 'https://example.com/charts', components: { Bar: { name: 'Bar' } } };
  assertThrows(
    () => {
      withA2uiOutput(createAgentLoop({ modelProvider: createFakeChatModelProvider('t', []) }), {
        catalogs: [BASIC_CATALOG_DEFINITION, charts],
        format: createExpressInferenceFormat,
        surfaces: createA2uiSurfaceStore(),
        macros: { expander: createA2uiMacroExpander({ macros: [] }), context: () => undefined },
      });
    },
    TypeError,
    'base catalogs',
  );

  // The renderer has only one of the two catalogs, and a macro may use both.
  const { chunks, system } = await answer('Hello <a2ui>', {
    catalogs: [BASIC_CATALOG_DEFINITION, charts],
    expander: { baseCatalogs: [BASIC_CATALOG_DEFINITION, charts] },
  });
  assertEquals(system, '');
  assertEquals(chunks[0], { type: 'text', delta: 'Hello <a2ui>' });
});

Deno.test('stop ends a macro that ignores its signal', async () => {
  const started = Promise.withResolvers<void>();
  const Slow = defineA2uiMacro({
    name: 'Slow',
    description: 'Never returns.',
    params: macroParamsObject({ title: a2uiDynamicString() }),
    authorize: () => true,
    expand: () => {
      started.resolve();
      return new Promise(() => {});
    },
  });
  const provider = createFakeChatModelProvider('test', [[
    { type: 'text', delta: '<a2ui>surface("s")\n' },
    { type: 'text', delta: 'root = Slow("x")</a2ui> Done.' },
  ]]);
  const surfaces = createA2uiSurfaceStore();
  const loop = withA2uiOutput(createAgentLoop({ modelProvider: provider }), {
    catalogs: [BASIC_CATALOG_DEFINITION],
    format: createExpressInferenceFormat,
    capabilities: { '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] } },
    surfaces,
    macros: {
      expander: createA2uiMacroExpander({ macros: [Slow] }),
      context: () => ({ principal: PRINCIPAL }),
    },
  });
  const chunks = Array.fromAsync(loop.run(INPUT));
  await started.promise;
  loop.stop();
  // The block has no end, because nothing of it was accepted.
  assertEquals(await chunks, [
    { type: 'a2ui-stream-status', status: 'streaming', isFinal: false },
    { type: 'done' },
  ]);
  assertEquals(loop.state, 'aborted');
  assertEquals(surfaces.listSurfaces(), []);
});
