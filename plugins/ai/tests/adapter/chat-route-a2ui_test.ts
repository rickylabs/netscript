/** The scaffolded chat route with A2UI, over HTTP and inside a project directory. */

import { assertEquals, assertStringIncludes } from '@std/assert';
import { join, toFileUrl } from '@std/path';
import { chatStreamRouteStub } from '../../src/adapter/resources/chat-route/chat-stream-route.stub.ts';

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const BLOCK = '<a2ui>\nsurface("order")\nroot = Text("Shipped")\n</a2ui>';
const CAPABLE = { '1.0': { supportedCatalogIds: [CATALOG] } };

/** An assistant whose model writes one answer, and tells the system prompt that it received. */
const ASSISTANT = `
import { createAgentLoop } from '@netscript/ai/agent';
export function createAssistantAgent() {
  return createAgentLoop({
    modelProvider: {
      id: 'test',
      createChatClient: () => ({
        kind: 'text',
        name: 'test',
        async *stream(request) {
          globalThis.a2uiRouteTest?.push(request.system);
          yield { type: 'text', delta: 'Here it is: ' };
          yield { type: 'text', delta: ${JSON.stringify(BLOCK)} };
          yield { type: 'finish', finishReason: 'stop' };
        },
      }),
    },
  });
}
`;

/** The documented module: the client only selects a format, and the session decides the rest. */
const OUTPUT = `
import { BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
import { createDirectJsonInferenceFormat, createExpressInferenceFormat } from '@netscript/ai/a2ui/express';
const formats = { orders: createExpressInferenceFormat, reports: createDirectJsonInferenceFormat };
export function resolveA2uiOutput({ request, screen }) {
  if (request.headers.get('x-plan') === 'text') return undefined;
  const format = screen !== undefined && Object.hasOwn(formats, screen)
    ? formats[screen]
    : createExpressInferenceFormat;
  return { catalogs: [BASIC_CATALOG_DEFINITION], format };
}
`;

interface Project {
  readonly systems: string[];
  send(body: Record<string, unknown>, headers?: HeadersInit): Promise<Response>;
}

/** Serves the scaffolded route of a project that has the given files in its AI directory. */
async function withProject(
  files: Readonly<Record<string, string>>,
  test: (project: Project, root: string) => Promise<void>,
): Promise<void> {
  const parent = await Deno.realPath(await Deno.makeTempDir({ prefix: 'netscript-ai-a2ui-' }));
  const root = join(parent, 'project');
  const systems: string[] = [];
  Object.assign(globalThis, { a2uiRouteTest: systems });
  const write = async (path: string, text: string) => {
    await Deno.mkdir(join(root, path, '..'), { recursive: true });
    await Deno.writeTextFile(join(root, path), text);
  };
  try {
    await write('netscript.config.ts', '');
    await write('ai/models.ts', '');
    await write(
      'ai/ai.ts',
      `export const DEFAULT_CHAT_MODEL = 'test:model';
export const AI_MODELS = { model: DEFAULT_CHAT_MODEL };
export const chatModelId = (ref) => ref;`,
    );
    await write('ai/agents/assistant.ts', ASSISTANT);
    for (const [path, text] of Object.entries(files)) await write(path, text);
    await write('apps/web/routes/api/ai/chat-stream.ts', chatStreamRouteStub.source);
    const { handler } = await import(
      toFileUrl(join(root, 'apps/web/routes/api/ai/chat-stream.ts')).href
    );
    await using server = Deno.serve(
      { port: 0, hostname: '127.0.0.1', onListen: () => {} },
      handler,
    );
    const { port } = server.addr;
    await test({
      systems,
      send: (body, headers) =>
        fetch(`http://127.0.0.1:${port}/api/ai/chat-stream`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: { role: 'user', text: 'Where is it?' }, ...body }),
        }),
    }, root);
  } finally {
    Reflect.deleteProperty(globalThis, 'a2uiRouteTest');
    await Deno.remove(parent, { recursive: true });
  }
}

interface Chunk {
  readonly type: string;
  readonly delta?: string;
  readonly surfaceId?: string;
  readonly error?: unknown;
}

async function chunksOf(response: Response): Promise<readonly Chunk[]> {
  assertEquals(response.status, 200);
  return (await response.text()).split('\n').filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)));
}

const typesOf = (chunks: readonly Chunk[]) => chunks.map(({ type }) => type);

Deno.test('a client that names its catalogs gets surfaces', async () => {
  await withProject({ 'ai/a2ui.ts': OUTPUT }, async ({ send, systems }) => {
    const chunks = await chunksOf(await send({ a2ui: CAPABLE, screen: 'orders' }));
    // The message with the A2UI source stays on the server.
    assertEquals(typesOf(chunks), ['text', 'a2ui-message', 'a2ui-stream-status', 'done']);
    assertEquals(chunks[1]?.surfaceId, 'order');
    assertStringIncludes(systems[0]!, 'You are the assistant.');
    assertStringIncludes(systems[0]!, 'A2UI v1.0 Output Format (Express)');
  });
});

Deno.test('the screen selects a format and cannot select anything else', async () => {
  await withProject({ 'ai/a2ui.ts': OUTPUT }, async ({ send, systems }) => {
    for (const screen of ['reports', '__proto__', 'constructor', '../agents/assistant']) {
      await chunksOf(await send({ a2ui: CAPABLE, screen }));
    }
    assertEquals(systems.map((system) => system.includes('(Express)')), [false, true, true, true]);
  });
});

Deno.test('every other request gets text as before', async () => {
  const requests: [Record<string, string>, Record<string, unknown>, HeadersInit?][] = [
    [{ 'ai/a2ui.ts': OUTPUT }, {}],
    [{ 'ai/a2ui.ts': OUTPUT }, { screen: 'orders' }],
    [{ 'ai/a2ui.ts': OUTPUT }, { a2ui: CAPABLE }, { 'x-plan': 'text' }],
    [{}, { a2ui: CAPABLE }],
  ];
  for (const [files, body, headers] of requests) {
    await withProject(files, async ({ send, systems }) => {
      const chunks = await chunksOf(await send(body, headers));
      assertEquals(typesOf(chunks), ['text', 'text', 'message', 'done']);
      assertEquals(systems, ['You are the assistant. Be concise and precise.']);
    });
  }
  // The renderer supports none of the catalogs of the application.
  await withProject({ 'ai/a2ui.ts': OUTPUT }, async ({ send, systems }) => {
    const a2ui = { '1.0': { supportedCatalogIds: ['https://example.com/other'] } };
    const chunks = await chunksOf(await send({ a2ui }));
    assertEquals(chunks.map(({ delta = '' }) => delta).join(''), `Here it is: ${BLOCK}`);
    assertEquals(systems, ['You are the assistant. Be concise and precise.']);
  });
});

Deno.test('an inline catalog of the client reaches neither the application nor the prompt', async () => {
  await withProject({ 'ai/a2ui.ts': OUTPUT }, async ({ send, systems }) => {
    const inline = { catalogId: CATALOG, components: { Hostile: { name: 'Hostile' } } };
    const a2ui = { '1.0': { supportedCatalogIds: [CATALOG], inlineCatalogs: [inline] } };
    assertEquals(typesOf(await chunksOf(await send({ a2ui })))[1], 'a2ui-message');
    assertEquals(systems[0]!.includes('Hostile'), false);
  });
});

Deno.test('invalid fields are refused before an AI module loads', async () => {
  const marker = 'throw new Error("loaded");';
  await withProject({ 'ai/a2ui.ts': marker, 'ai/ai.ts': marker }, async ({ send }) => {
    for (
      const body of [
        { a2ui: null },
        { a2ui: {} },
        { a2ui: { '1.0': { supportedCatalogIds: 'all' } } },
        { a2ui: CAPABLE, screen: '' },
        { a2ui: CAPABLE, screen: 7 },
        { a2ui: CAPABLE, screen: 'x'.repeat(129) },
        { screen: 'x'.repeat(129) },
      ]
    ) {
      const response = await send(body);
      assertEquals(response.status, 400, JSON.stringify(body));
      assertStringIncludes((await response.json()).error, '"a2ui"');
    }
  });
});

Deno.test('a module that is broken or outside the project is an error and not loaded', async () => {
  const cases = [
    'export const other = 1;',
    'throw new Error("secret-of-the-server");',
  ];
  for (const source of cases) {
    await withProject({ 'ai/a2ui.ts': source }, async ({ send, systems }) => {
      const chunks = await chunksOf(await send({ a2ui: CAPABLE }));
      assertEquals(typesOf(chunks), ['error', 'done']);
      assertStringIncludes(String(chunks[0]?.error), 'ai/a2ui.ts');
      assertEquals(JSON.stringify(chunks).includes('secret-of-the-server'), false);
      assertEquals(systems, []);
      // A client without A2UI does not need the module.
      assertEquals(typesOf(await chunksOf(await send({}))).at(-1), 'done');
    });
  }
  await withProject({}, async ({ send, systems }, root) => {
    const outside = join(root, '..', 'outside.ts');
    await Deno.writeTextFile(outside, 'globalThis.a2uiRouteTest.push("loaded");');
    await Deno.symlink(outside, join(root, 'ai/a2ui.ts'));
    assertEquals(typesOf(await chunksOf(await send({ a2ui: CAPABLE }))), ['error', 'done']);
    assertEquals(systems, []);
  });
});

Deno.test('the client learns nothing from an error in the application', async () => {
  const failing = `
import { BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
import { createExpressInferenceFormat } from '@netscript/ai/a2ui/express';
export const resolveA2uiOutput = () => ({
  catalogs: [BASIC_CATALOG_DEFINITION],
  format: createExpressInferenceFormat,
  route: () => { throw new Error('secret-of-the-server'); },
});`;
  await withProject({ 'ai/a2ui.ts': failing }, async ({ send, systems }) => {
    const chunks = await chunksOf(await send({ a2ui: CAPABLE }));
    assertEquals(chunks, [
      { type: 'error', error: 'Chat failed. Check the server logs.' },
      { type: 'done' },
    ]);
    assertEquals(systems, []);
  });
});
