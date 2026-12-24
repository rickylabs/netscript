/** An agent loop that answers with A2UI: negotiation, stream, route, abort and errors. */

import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { createAgentLoop } from '../agent.ts';
import type { AgentLoop, AgentLoopInput } from '../agent.ts';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiRendererCapabilities,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import {
  type A2uiOutputOptions,
  negotiateA2uiCatalogs,
  withA2uiOutput,
} from '../src/a2ui/agent/mod.ts';
import {
  type A2uiDecisionModel,
  createA2uiDecisionRouter,
  createDecisionInferenceFormat,
  defineA2uiScreen,
} from '../src/a2ui/decision/mod.ts';
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
} from '../src/a2ui/express/mod.ts';
import type { A2uiInferenceError, A2uiInferenceFormat } from '../src/a2ui/inference/mod.ts';
import type { AgentChunk } from '../src/contracts/chunk.ts';
import type { ChatClientEvent } from '../src/ports/chat-client.ts';
import {
  createFakeAgentLoop,
  createFakeChatModelProvider,
  createInMemoryToolRegistry,
} from '../src/testing/mod.ts';

const MODEL = 'test:model';
const CAPABLE: A2uiRendererCapabilities = {
  '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] },
};
const CHARTS = { catalogId: 'https://example.com/charts', components: {} };
const INPUT: AgentLoopInput = {
  model: MODEL,
  system: 'Be brief.',
  messages: [{ role: 'user', content: 'Show it.' }],
};
const SECRET = 'sk-proj-0123456789abcdefghijABCDEFGHIJ';
const BLOCK = '<a2ui>\nsurface("s")\nroot = Text("Ready")\n</a2ui>';

/** One model step that writes the text in chunks of the given size. */
function step(text: string, size = 7): ChatClientEvent[] {
  const events: ChatClientEvent[] = [];
  for (let at = 0; at < text.length; at += size) {
    events.push({ type: 'text', delta: text.slice(at, at + size) });
  }
  return [...events, { type: 'finish', finishReason: 'stop' }];
}

function agent(turns: readonly (readonly ChatClientEvent[])[]) {
  const provider = createFakeChatModelProvider('test', turns);
  return { provider, loop: createAgentLoop({ modelProvider: provider }) };
}

function options(overrides: Partial<A2uiOutputOptions> = {}): A2uiOutputOptions {
  return {
    catalogs: [BASIC_CATALOG_DEFINITION],
    format: createExpressInferenceFormat,
    capabilities: CAPABLE,
    ...overrides,
  };
}

async function collect(chunks: AsyncIterable<AgentChunk>): Promise<AgentChunk[]> {
  return await Array.fromAsync(chunks);
}

function textOf(chunks: readonly AgentChunk[]): string {
  return chunks.map((chunk) => chunk.type === 'text' ? chunk.delta : '').join('');
}

function statusesOf(chunks: readonly AgentChunk[]): string[] {
  return chunks.flatMap((chunk) =>
    chunk.type === 'a2ui-stream-status' ? [chunk.error?.code ?? chunk.status] : []
  );
}

function surfacesOf(chunks: readonly AgentChunk[]): (string | undefined)[] {
  return chunks.flatMap((chunk) => chunk.type === 'a2ui-message' ? [chunk.surfaceId] : []);
}

Deno.test('the server keeps the definitions of the catalogs that the renderer names', () => {
  const hostile = { catalogId: 'https://example.com/hostile', components: {} };
  const forged = { catalogId: A2UI_BASIC_CATALOG_ID, components: {} };
  const capabilities: A2uiRendererCapabilities = {
    '1.0': {
      supportedCatalogIds: [hostile.catalogId, A2UI_BASIC_CATALOG_ID],
      inlineCatalogs: [hostile, forged],
    },
  };
  const negotiated = negotiateA2uiCatalogs(capabilities, [CHARTS, BASIC_CATALOG_DEFINITION]);
  assertEquals(negotiated.length, 1);
  assert(negotiated[0] === BASIC_CATALOG_DEFINITION);
  assertEquals(negotiateA2uiCatalogs(undefined, [BASIC_CATALOG_DEFINITION]), []);
});

Deno.test('a client without A2UI gets the run unchanged', async () => {
  for (
    const capabilities of [undefined, { '1.0': { supportedCatalogIds: [CHARTS.catalogId] } }]
  ) {
    const text = `Before ${BLOCK} after`;
    const plain = agent([step(text)]);
    const { loop, provider } = agent([step(text)]);
    const chunks = await collect(withA2uiOutput(loop, options({ capabilities })).run(INPUT));
    assertEquals(chunks, await collect(plain.loop.run(INPUT)));
    assertEquals(provider.requests[0]?.system, 'Be brief.');
  }
});

Deno.test('a block becomes messages and the text around it stays text', async () => {
  for (const size of [1, 7, 10_000]) {
    const { loop, provider } = agent([step(`Here it is:\n${BLOCK}\nAnything else?`, size)]);
    const output = withA2uiOutput(loop, options());
    const chunks = await collect(output.run(INPUT));

    assertEquals(textOf(chunks), 'Here it is:\n\nAnything else?');
    assertEquals(surfacesOf(chunks), ['s']);
    assertEquals(
      statusesOf(chunks),
      size === 10_000 ? ['complete'] : ['streaming', 'complete'],
    );
    assertEquals(output.state, 'done');
    // The next step and the next turn read what the model wrote.
    const message = chunks.find((chunk) => chunk.type === 'message');
    assertStringIncludes(message?.message.content as string, BLOCK);
    const system = provider.requests[0]?.system ?? '';
    assert(system.startsWith('Be brief.\n\n'));
    assertStringIncludes(system, createExpressInferenceFormat().promptSnippet());
  }
});

Deno.test('the application selects the format', async () => {
  const messages: AgentToRendererMessage[] = [{
    version: '1.0',
    createSurface: {
      surfaceId: 'json',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{ id: 'root', component: 'Text', text: 'Ready' }],
    },
  }];
  const { loop, provider } = agent([step(`<a2ui>${JSON.stringify(messages)}</a2ui>`)]);
  const chunks = await collect(
    withA2uiOutput(loop, options({ format: createDirectJsonInferenceFormat })).run({
      model: MODEL,
      messages: INPUT.messages,
    }),
  );
  assertEquals(surfacesOf(chunks), ['json']);
  assertEquals(
    provider.requests[0]?.system,
    createDirectJsonInferenceFormat().promptSnippet(),
  );
});

Deno.test('a rejected block is reported and the answer continues', async () => {
  const rejected: A2uiInferenceError[] = [];
  const { loop } = agent([
    step(`A <a2ui>root = Script("${SECRET}")</a2ui> B ${BLOCK} C ${BLOCK} D`),
  ]);
  const chunks = await collect(
    withA2uiOutput(loop, options({ onRejectedBlock: (error) => rejected.push(error) })).run(INPUT),
  );
  assertEquals(textOf(chunks).replace(/\s+/g, ' '), 'A B C D');
  assertEquals(surfacesOf(chunks), ['s']);
  const errors = chunks.flatMap((chunk) =>
    chunk.type === 'a2ui-stream-status' && chunk.status === 'error' ? [chunk] : []
  );
  // The first block uses an unknown component, and the last one creates "s" again.
  assertEquals(errors.length, 2);
  assertEquals(errors.map(({ isFinal, surfaceId }) => [isFinal, surfaceId]), [
    [false, undefined],
    [false, undefined],
  ]);
  assertEquals(errors.map(({ error }) => error?.code), rejected.map(({ code }) => code));
  assertEquals(errors[1]?.error?.code, 'DUPLICATE_SURFACE');
  const sent = chunks.filter(({ type }) => type.startsWith('a2ui') || type === 'text');
  assertEquals(JSON.stringify(sent).includes(SECRET), false);
});

Deno.test('a block with a secret as the ID of its surface sends nothing of it', async () => {
  const { loop } = agent([step(BLOCK.replace('"s"', `"${SECRET}"`))]);
  const chunks = await collect(withA2uiOutput(loop, options()).run(INPUT));
  assertEquals(statusesOf(chunks), ['streaming', 'A2UI_SECRET']);
  const sent = chunks.filter(({ type }) => type.startsWith('a2ui') || type === 'text');
  assertEquals(JSON.stringify(sent).includes(SECRET), false);
});

Deno.test('a block that the step cuts off is truncated', async () => {
  const { loop } = agent([[
    { type: 'text', delta: 'Look: <a2ui>root = Text("Rea' },
    { type: 'finish', finishReason: 'length' },
  ]]);
  const chunks = await collect(withA2uiOutput(loop, options()).run(INPUT));
  assertEquals(chunks.map(({ type }) => type), [
    'text',
    'a2ui-stream-status',
    'a2ui-stream-status',
    'message',
    'done',
  ]);
  assertEquals(statusesOf(chunks), ['streaming', 'A2UI_STREAM_TRUNCATED']);
});

Deno.test('an empty block ends the announced stream', async () => {
  const format = (): A2uiInferenceFormat => ({
    name: 'acme-none',
    catalogs: [BASIC_CATALOG_DEFINITION],
    promptSnippet: () => 'Write nothing.',
    compile: () => [],
  });
  const { loop } = agent([step('<a2ui>\n</a2ui>ok', 4)]);
  const chunks = await collect(withA2uiOutput(loop, options({ format })).run(INPUT));
  assertEquals(statusesOf(chunks), ['streaming', 'complete']);
  assertEquals(textOf(chunks), 'ok');
});

Deno.test('the steps of one run share the surfaces', async () => {
  const provider = createFakeChatModelProvider('test', [
    [
      { type: 'text', delta: BLOCK },
      { type: 'tool-call', toolCall: { id: '1', name: 'load', arguments: '{}' } },
      { type: 'finish', finishReason: 'tool-calls' },
    ],
    step('<a2ui>\nsurface("s", update=true)\nroot = Text("Loaded")\n</a2ui>'),
  ]);
  const tools = createInMemoryToolRegistry();
  tools.register(
    { name: 'load', description: 'Load', parameters: { type: 'object' } },
    ({ id }) => ({ toolCallId: id, content: 'ok', state: 'complete' }),
  );
  const surfaces = createA2uiSurfaceStore();
  const chunks = await collect(
    withA2uiOutput(createAgentLoop({ modelProvider: provider, tools }), options({ surfaces }))
      .run(INPUT),
  );
  assertEquals(surfacesOf(chunks), ['s', 's']);
  assertEquals(surfaces.getSurface('s')?.components.get('root')?.text, 'Loaded');
  assertEquals(provider.requests.length, 2);
  assertEquals(provider.requests[1]?.system, provider.requests[0]?.system);
});

Deno.test('a format without checks of its own cannot leave the catalogs', async () => {
  const compile = (component: Record<string, unknown>): A2uiInferenceFormat => ({
    name: 'acme-raw',
    catalogs: [BASIC_CATALOG_DEFINITION],
    promptSnippet: () => 'Write it.',
    compile: () => [{
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', ...component }],
      },
    }],
  });
  for (
    const component of [
      { component: 'Script', text: 'x' },
      { text: 'x', onLoad: 'x' },
      { text: 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789' },
      { text: { '@call': 'steal', args: {} } },
    ]
  ) {
    const { loop } = agent([step('<a2ui>x</a2ui>')]);
    const surfaces = createA2uiSurfaceStore();
    const chunks = await collect(
      withA2uiOutput(loop, options({ format: () => compile(component), surfaces })).run(INPUT),
    );
    assertEquals(surfacesOf(chunks), []);
    assertEquals(chunks.filter((c) => c.type === 'a2ui-stream-status').at(-1)?.status, 'error');
    assertEquals(surfaces.listSurfaces(), []);
  }
});

Deno.test('a format without a prompt leaves the run as text', async () => {
  const elsewhere = defineA2uiScreen({
    id: 'chart',
    description: 'A chart.',
    catalogs: [{ catalogId: 'https://example.com/charts', components: { Bar: { name: 'Bar' } } }],
    slots: {},
    components: [{ id: 'root', component: 'Bar' }],
  });
  const { loop, provider } = agent([step('Hello <a2ui>')]);
  const chunks = await collect(
    withA2uiOutput(
      loop,
      options({ format: createDecisionInferenceFormat({ screens: [elsewhere] }) }),
    )
      .run(INPUT),
  );
  assertEquals(textOf(chunks), 'Hello <a2ui>');
  assertEquals(provider.requests[0]?.system, 'Be brief.');
});

Deno.test('a setup that fails ends the run before the model is called', async () => {
  const { loop, provider } = agent([step('Hello')]);
  const cause = new Error('postgres://user:password@db/orders');
  const output = withA2uiOutput(
    loop,
    options({
      format: () => {
        throw cause;
      },
    }),
  );
  assertEquals(await collect(output.run(INPUT)), [
    { type: 'error', error: 'The A2UI output could not be prepared.', cause },
    { type: 'done' },
  ]);
  assertEquals(output.state, 'errored');
  assertEquals(provider.requests.length, 0);
});

const ORDER = defineA2uiScreen({
  id: 'order-status',
  description: 'The state of one order.',
  slots: { number: { type: 'text', required: true, from: '/order/number' } },
  components: [{ id: 'root', component: 'Text', text: { '@path': '/number' } }],
});

function routerWith(needed: boolean, confidence = 0.9) {
  const model: A2uiDecisionModel = {
    decide: ({ questions }) =>
      Promise.resolve(questions.map((question) => ({
        id: question.id,
        value: question.kind === 'yes-no' ? needed : question.options[0]!.id,
        confidence,
      }))),
  };
  return createA2uiDecisionRouter({ screens: [ORDER], model });
}

Deno.test('a route answers with a screen and calls no language model', async () => {
  const router = routerWith(true);
  const { loop, provider } = agent([step('unused')]);
  const surfaces = createA2uiSurfaceStore();
  const seen: unknown[] = [];
  const output = withA2uiOutput(
    loop,
    options({
      catalogs: [CHARTS, BASIC_CATALOG_DEFINITION],
      surfaces,
      route: (input, { catalogs, signal }) => {
        seen.push(input, catalogs);
        return router.route({
          state: 'Where is it?',
          facts: { order: { number: '8492' } },
          surfaceId: 'order',
          catalogs,
          signal,
        });
      },
    }),
  );
  const chunks = await collect(output.run(INPUT));
  assertEquals(chunks.map(({ type }) => type), [
    'a2ui-message',
    'a2ui-stream-status',
    'message',
    'done',
  ]);
  assertEquals(seen, [INPUT, [BASIC_CATALOG_DEFINITION]]);
  assertEquals(surfaces.getSurface('order')?.dataModel, { number: '8492' });
  const message = chunks.find((chunk) => chunk.type === 'message');
  assertEquals(message?.message, {
    role: 'assistant',
    content: 'Showed the screen "order-status".',
  });
  assertEquals(output.state, 'done');
  assertEquals(provider.requests.length, 0);
});

Deno.test('a route can hand over to text or to the format', async () => {
  for (
    const [router, system] of [
      [routerWith(false), 'Be brief.'],
      [routerWith(true, 0.1), undefined],
    ] as const
  ) {
    const { loop, provider } = agent([step(BLOCK)]);
    const chunks = await collect(
      withA2uiOutput(
        loop,
        options({
          route: (_input, { catalogs, signal }) => router.route({ state: 'Hi', catalogs, signal }),
        }),
      ).run(INPUT),
    );
    if (system) {
      assertEquals(provider.requests[0]?.system, system);
      assertEquals(textOf(chunks), BLOCK);
    } else assertEquals(surfacesOf(chunks), ['s']);
  }
});

Deno.test('a route that fails ends the run and never reaches the language model', async () => {
  const router = routerWith(true);
  const { loop, provider } = agent([step('Hello')]);
  const output = withA2uiOutput(
    loop,
    options({ route: () => router.route({ state: 'Hi', facts: { note: SECRET } }) }),
  );
  const chunks = await collect(output.run(INPUT));
  assertEquals(chunks.map(({ type }) => type), ['error', 'done']);
  assertEquals(chunks[0]?.type === 'error' && chunks[0].error, 'The A2UI route failed.');
  assertEquals(output.state, 'errored');
  assertEquals(provider.requests.length, 0);
});

Deno.test('a route cannot answer with something outside the catalogs', async () => {
  const { loop } = agent([]);
  const chunks = await collect(
    withA2uiOutput(
      loop,
      options({
        route: () => ({
          kind: 'surface',
          screen: 'x',
          surfaceId: 'x',
          confidence: 1,
          messages: [{
            version: '1.0',
            createSurface: { surfaceId: 'x', components: [{ id: 'root', component: 'Script' }] },
          }],
        }),
      }),
    ).run(INPUT),
  );
  assertEquals(chunks.map(({ type }) => type), ['error', 'done']);
});

Deno.test('stop ends a route that ignores its signal', async () => {
  const { loop, provider } = agent([step('Hello')]);
  const started = Promise.withResolvers<AbortSignal>();
  const output = withA2uiOutput(
    loop,
    options({
      route: (_input, { signal }) => {
        started.resolve(signal);
        return new Promise(() => {});
      },
    }),
  );
  assertEquals(output.state, 'idle');
  const chunks = collect(output.run(INPUT));
  const signal = await started.promise;
  assertEquals(output.state, 'running');
  output.stop();
  assertEquals(await chunks, [{ type: 'done' }]);
  assertEquals(signal.aborted, true);
  assertEquals(output.state, 'aborted');
  assertEquals(provider.requests.length, 0);
});

Deno.test('the signal of the run stops the route and the model', async () => {
  const early = agent([step('Hello')]);
  assertEquals(
    await collect(
      withA2uiOutput(early.loop, options()).run(INPUT, { signal: AbortSignal.abort() }),
    ),
    [{ type: 'done' }],
  );
  assertEquals(early.provider.requests.length, 0);

  const { loop } = agent([step('One two three four', 4)]);
  const abort = new AbortController();
  const output = withA2uiOutput(loop, options());
  const chunks: AgentChunk[] = [];
  for await (const chunk of output.run(INPUT, { signal: abort.signal })) {
    chunks.push(chunk);
    abort.abort();
  }
  assertEquals(chunks.at(-1)?.type, 'done');
  assertEquals(output.state, 'aborted');
});

/** Runs until the predicate holds, stops, and returns everything that still arrives. */
async function stopAt(
  output: AgentLoop,
  isReached: (chunk: AgentChunk) => boolean,
): Promise<AgentChunk[]> {
  const chunks: AgentChunk[] = [];
  for await (const chunk of output.run(INPUT)) {
    chunks.push(chunk);
    if (isReached(chunk)) output.stop();
  }
  assertEquals(chunks.at(-1), { type: 'done' });
  assertEquals(output.state, 'aborted');
  return chunks;
}

Deno.test('a run that stops inside a block reports no end of it', async () => {
  const { loop } = agent([step(`${BLOCK} and ${BLOCK}`)]);
  const surfaces = createA2uiSurfaceStore();
  const chunks = await stopAt(
    withA2uiOutput(loop, options({ surfaces })),
    (chunk) => chunk.type === 'a2ui-stream-status',
  );
  assertEquals(statusesOf(chunks), ['streaming']);
  assertEquals(surfacesOf(chunks), []);
  assertEquals(surfaces.getSurface('s'), undefined);
});

Deno.test('an accepted block arrives as a whole, also after a stop', async () => {
  const messages = ['s', 't'].map((surfaceId) => ({
    version: '1.0',
    createSurface: {
      surfaceId,
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{ id: 'root', component: 'Text', text: 'Ready' }],
    },
  }));
  const text = `<a2ui>${JSON.stringify(messages)}</a2ui> and <a2ui>[]</a2ui>`;
  const surfaces = createA2uiSurfaceStore();
  const chunks = await stopAt(
    withA2uiOutput(
      agent([step(text, text.length)]).loop,
      options({ surfaces, format: createDirectJsonInferenceFormat }),
    ),
    (chunk) => chunk.type === 'a2ui-message',
  );
  assertEquals(surfacesOf(chunks), ['s', 't']);
  assertEquals(statusesOf(chunks), ['complete']);
  assertEquals(textOf(chunks), '');
  assert(surfaces.getSurface('s') && surfaces.getSurface('t'));
});

Deno.test('a screen of a route arrives as a whole, and the run still counts as stopped', async () => {
  const router = routerWith(true);
  const { loop, provider } = agent([step('unused')]);
  const surfaces = createA2uiSurfaceStore();
  const output = withA2uiOutput(
    loop,
    options({
      surfaces,
      route: (_input, { catalogs, signal }) =>
        router.route({
          state: 'Where is it?',
          facts: { order: { number: '8492' } },
          surfaceId: 'order',
          catalogs,
          signal,
        }),
    }),
  );
  const chunks = await stopAt(output, (chunk) => chunk.type === 'a2ui-message');
  assertEquals(surfacesOf(chunks), ['order']);
  assertEquals(statusesOf(chunks), ['complete']);
  assert(surfaces.getSurface('order'));
  assertEquals(provider.requests.length, 0);
});

Deno.test('a run can follow another one', async () => {
  const { loop } = agent([step(BLOCK), step(BLOCK)]);
  const output = withA2uiOutput(loop, options());
  // Each run starts without surfaces, so both may create "s".
  for (let run = 0; run < 2; run++) {
    assertEquals(surfacesOf(await collect(output.run(INPUT))), ['s']);
    assertEquals(output.state, 'done');
  }
});

Deno.test('a custom loop keeps its shape and its end', async () => {
  const output = withA2uiOutput(
    createFakeAgentLoop([{ type: 'text', delta: `${BLOCK}\nDone <a` }]),
    options(),
  );
  assertEquals(Object.keys(output), ['run']);
  const chunks = await collect(output.run(INPUT));
  assertEquals(surfacesOf(chunks), ['s']);
  assertEquals(textOf(chunks), '\nDone <a');
});

Deno.test('a block over the limit is rejected', async () => {
  const { loop } = agent([step(`<a2ui>${'x'.repeat(40)}</a2ui> rest`)]);
  const chunks = await collect(withA2uiOutput(loop, options({ maxBlockLength: 20 })).run(INPUT));
  assertEquals(statusesOf(chunks), ['streaming', 'A2UI_BLOCK_TOO_LONG']);
});

Deno.test('the options with macros are checked at once', () => {
  assertThrows(
    () =>
      withA2uiOutput(
        createFakeAgentLoop([]),
        options({
          macros: {
            expander: {
              baseCatalogs: [BASIC_CATALOG_DEFINITION],
              transformCatalogs: () => [],
              expandMessages: () => Promise.reject(new Error('unused')),
            },
            context: () => undefined,
          },
        }),
      ),
    TypeError,
    'surfaces',
  );
});
