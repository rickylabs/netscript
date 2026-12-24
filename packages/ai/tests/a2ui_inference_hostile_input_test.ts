/**
 * Input that is built to break a format: reserved surface IDs, child slots with foreign content, deep
 * nesting, long prose, and private text in every place where an error could repeat it.
 */

import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  type A2uiCatalogDefinition,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
  parseAgentToRendererMessage,
} from '../src/a2ui/mod.ts';
import { createDecisionInferenceFormat, defineA2uiScreen } from '../src/a2ui/decision/mod.ts';
import { createElementalInferenceFormat } from '../src/a2ui/elemental/mod.ts';
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
} from '../src/a2ui/express/mod.ts';
import {
  A2uiInferenceError,
  type A2uiInferenceFormat,
  assertClosedCatalogMessages,
  openA2uiInferenceStream,
} from '../src/a2ui/inference/mod.ts';

const BASIC = BASIC_CATALOG_DEFINITION.catalogId;
const CATALOGS = [BASIC_CATALOG_DEFINITION];
const FORMATS: readonly A2uiInferenceFormat[] = [
  createDirectJsonInferenceFormat(CATALOGS),
  createExpressInferenceFormat(CATALOGS),
  createElementalInferenceFormat(CATALOGS),
  createDecisionInferenceFormat({
    screens: [
      defineA2uiScreen({
        id: 'member',
        description: 'One member.',
        catalogs: CATALOGS,
        slots: {
          name: { type: 'text', required: true },
          role: { type: 'choice', options: ['owner', 'guest'] },
          tags: { type: 'list', fields: { label: { type: 'text' } } },
        },
        components: [{ id: 'root', component: 'Text', text: { '@path': '/name' } }],
      }),
    ],
  })(CATALOGS),
];
const [DIRECT_JSON, EXPRESS, ELEMENTAL, DECISION] = FORMATS as [
  A2uiInferenceFormat,
  A2uiInferenceFormat,
  A2uiInferenceFormat,
  A2uiInferenceFormat,
];

const surface = (...components: readonly Record<string, unknown>[]) => ({
  version: '1.0',
  createSurface: { surfaceId: 's', catalogId: BASIC, components },
});
const asMessages = (...messages: readonly unknown[]) =>
  messages as unknown as readonly AgentToRendererMessage[];

function errorOf(run: () => unknown): A2uiInferenceError {
  return assertThrows(run, A2uiInferenceError);
}

// --- Reserved surface IDs ------------------------------------------------------------------------

for (const surfaceId of ['__proto__', 'constructor', 'prototype']) {
  Deno.test(`no way in accepts the surface ID ${surfaceId}`, () => {
    const messages = [
      { version: '1.0', createSurface: { surfaceId, catalogId: BASIC } },
      {
        version: '1.0',
        updateComponents: { surfaceId, components: [{ id: 'root', component: 'Text', text: 'a' }] },
      },
      { version: '1.0', updateDataModel: { surfaceId, path: '/a', value: 1 } },
      { version: '1.0', deleteSurface: { surfaceId } },
    ];
    for (const message of messages) {
      assert(!parseAgentToRendererMessage(message).ok, JSON.stringify(message));
      errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
      errorOf(() => DIRECT_JSON.compile(JSON.stringify(message)));
    }
    errorOf(() => EXPRESS.compile(`surface("${surfaceId}")\nroot = Text("a")`));
    errorOf(() =>
      ELEMENTAL.compile(`<body id="${surfaceId}"><ui-text id="root" text="a"/></body>`)
    );
    errorOf(() =>
      DECISION.compile(JSON.stringify({ screen: 'member', surfaceId, slots: { name: 'a' } }))
    );
  });
}

// --- Child slots ---------------------------------------------------------------------------------

const CALL = { '@call': 'openUrl', args: { url: 'https://acme.example' } };
const CHILD_LISTS: Readonly<Record<string, unknown>> = {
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

for (const [name, children] of Object.entries(CHILD_LISTS)) {
  Deno.test(`a child list rejects ${name}`, () => {
    const message = surface({ id: 'root', component: 'Column', children }, {
      id: 'item',
      component: 'Text',
      text: 'a',
    });
    errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
    errorOf(() => DIRECT_JSON.compile(JSON.stringify(message)));
    const script = `<script type="application/json" slot="children">${
      JSON.stringify(children)
    }</script>`;
    errorOf(() => ELEMENTAL.compile(`<ui-column>${script}</ui-column>`));
    assert(!createA2uiSurfaceStore({ catalogs: CATALOGS }).processMessage(message).ok);
  });
}

Deno.test('a child list accepts IDs and a template', () => {
  const item = { id: 'item', component: 'Text', text: 'a' };
  for (const children of [[], ['item'], { path: '/items', componentId: 'item' }]) {
    const message = surface({ id: 'root', component: 'Column', children }, item);
    assertClosedCatalogMessages(asMessages(message), CATALOGS);
    assert(createA2uiSurfaceStore({ catalogs: CATALOGS }).processMessage(message).ok);
  }
});

// --- Nesting -------------------------------------------------------------------------------------

function nest(depth: number, wrap: (inner: unknown) => unknown): unknown {
  let value: unknown = 1;
  for (let level = 0; level < depth; level++) value = wrap(value);
  return value;
}

const asMap = (inner: unknown) => ({ a: inner });
const asList = (inner: unknown) => [inner];

function deepMessages(depth: number): Readonly<Record<string, unknown>> {
  return {
    'data model': {
      version: '1.0',
      createSurface: { surfaceId: 's', catalogId: BASIC, dataModel: nest(depth, asMap) },
    },
    'data update': {
      version: '1.0',
      updateDataModel: { surfaceId: 's', path: '/a', value: nest(depth, asList) },
    },
    'data path': {
      version: '1.0',
      updateDataModel: { surfaceId: 's', path: '/a'.repeat(depth), value: 1 },
    },
    'component property': surface({
      id: 'root',
      component: 'ChoicePicker',
      options: [],
      value: nest(depth, asList),
    }),
    'surface metadata': {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: BASIC,
        metadata: { extensions: { acme: nest(depth, asMap) } },
      },
    },
    'renderer call': {
      version: '1.0',
      callRendererFunction: {
        functionCallId: 'c',
        callFunction: {
          '@call': 'required',
          catalogId: BASIC,
          args: { value: nest(depth, asMap) },
        },
      },
    },
    'function response': {
      version: '1.0',
      agentFunctionResponse: { functionCallId: 'c', value: nest(depth, asMap) },
    },
  };
}

for (const depth of [200, 5_000, 20_000]) {
  for (const [name, message] of Object.entries(deepMessages(depth))) {
    Deno.test(`${depth} levels in a ${name} are an error of the block`, () => {
      const error = errorOf(() => DIRECT_JSON.compile(JSON.stringify(message)));
      assertEquals(error.code, 'A2UI_TOO_DEEP');
      const direct = errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
      assertEquals(direct.code, 'A2UI_TOO_DEEP');
      const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
      store.processMessage(surface({ id: 'root', component: 'Text', text: 'a' }));
      assert(!store.processMessage(message).ok);
    });
  }
}

Deno.test('data of 60 levels passes', () => {
  const { 'data model': message } = deepMessages(60);
  DIRECT_JSON.compile(JSON.stringify(message));
  assert(createA2uiSurfaceStore({ catalogs: CATALOGS }).processMessage(message).ok);
});

Deno.test('a message that contains itself is an error of the block', () => {
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  const message = {
    version: '1.0',
    createSurface: { surfaceId: 's', catalogId: BASIC, dataModel: loop },
  };
  const error = errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
  assertEquals(error.code, 'A2UI_TOO_DEEP');
});

// --- Errors never repeat private text ------------------------------------------------------------

/** One text that looks like a secret, one that is only private, and one that is a valid name. */
const PRIVATE = {
  secret: 'sk-proj-0123456789abcdefghijABCDEFGHIJ',
  text: 'Ada 4711, private',
  name: 'AKIA0123456789ABCDEF',
};

const json = (value: unknown) => JSON.stringify(value);
/** Blocks with a mistake at or next to the private text. */
const LEAKS: readonly [string, A2uiInferenceFormat, (value: string) => string][] = [
  ['Express, two texts', EXPRESS, (v) => `root = Text("ok" ${json(v)})`],
  ['Express, a text as a statement', EXPRESS, (v) => json(v)],
  ['Express, a text as a map key', EXPRESS, (v) => `root = Text({ ${json(v)} "a" })`],
  ['Express, an escape', EXPRESS, (v) => `root = Text("\\u${v}")`],
  ['Express, an ID', EXPRESS, (v) => `root = Text("a", id=${json(v)})`],
  ['Express, a catalog', EXPRESS, (v) => `root = Text("a", catalogId=${json(v)})`],
  [
    'Express, the catalog of a surface',
    EXPRESS,
    (v) => `surface("s", ${json(v)})\nroot = Text("a")`,
  ],
  [
    'Express, a text where a number belongs',
    EXPRESS,
    (v) => `root = Slider(value=1, max=${json(v)})`,
  ],
  ['Express, an option', EXPRESS, (v) => `root = Text("a", variant=${json(v)})`],
  ['Express, a data key', EXPRESS, (v) => `$/a = { ${json(v)}: Text("a") }\nroot = Text("a")`],
  [
    'Express, a metadata key',
    EXPRESS,
    (v) => `surface("s", extensions={ ${json(v)}: 1 })\nroot = Text("a")`,
  ],
  ['Direct JSON, no JSON', DIRECT_JSON, (v) => `{ "a": ${json(v)} oops }`],
  ['Direct JSON, a message', DIRECT_JSON, (v) => json({ version: '1.0', [v]: {} })],
  [
    'Direct JSON, a key',
    DIRECT_JSON,
    (v) => json({ version: '1.0', deleteSurface: { surfaceId: 's', [v]: 1 } }),
  ],
  ['Direct JSON, an ID', DIRECT_JSON, (v) => json(surface({ id: v, component: 'Text', nope: 1 }))],
  ['Direct JSON, a component', DIRECT_JSON, (v) => json(surface({ id: 'root', component: v }))],
  [
    'Direct JSON, a property',
    DIRECT_JSON,
    (v) => json(surface({ id: 'root', component: 'Text', text: 'a', [v]: 1 })),
  ],
  [
    'Direct JSON, a catalog',
    DIRECT_JSON,
    (v) => json(surface({ id: 'root', component: 'Text', text: 'a', '@catalogId': v })),
  ],
  [
    'Direct JSON, a metadata key',
    DIRECT_JSON,
    (v) => json(surface({ id: 'root', component: 'Text', text: 'a', '@metadata': { [v]: 1 } })),
  ],
  [
    'Direct JSON, an extension key',
    DIRECT_JSON,
    (v) =>
      json(
        surface({
          id: 'root',
          component: 'Text',
          text: 'a',
          '@metadata': { extensions: { [`${v} `]: 1 } },
        }),
      ),
  ],
  [
    'Direct JSON, a function in a property',
    DIRECT_JSON,
    (v) => json(surface({ id: 'root', component: 'Text', text: { '@call': v, args: {} } })),
  ],
  [
    'Direct JSON, an argument',
    DIRECT_JSON,
    (v) =>
      json(
        surface({
          id: 'root',
          component: 'Text',
          text: { '@call': 'formatString', args: { value: 'a', [v]: 1 } },
        }),
      ),
  ],
  [
    'Direct JSON, a binding',
    DIRECT_JSON,
    (v) => json(surface({ id: 'root', component: 'Text', text: { '@path': `/${v}/__proto__` } })),
  ],
  [
    'Direct JSON, a data path',
    DIRECT_JSON,
    (v) =>
      json({ version: '1.0', updateDataModel: { surfaceId: 's', path: `/${v}/~9`, value: 1 } }),
  ],
  [
    'Direct JSON, a function',
    DIRECT_JSON,
    (v) =>
      json({
        version: '1.0',
        callRendererFunction: {
          functionCallId: 'c',
          callFunction: { '@call': v, catalogId: BASIC },
        },
      }),
  ],
  [
    'Direct JSON, a missing surface',
    DIRECT_JSON,
    (v) => json({ version: '1.0', deleteSurface: { surfaceId: v } }),
  ],
  ['Elemental, a function', ELEMENTAL, (v) => `<ui-call-function name="${v}"/>`],
  ['Elemental, a catalog', ELEMENTAL, (v) => `<ui-text catalog-id="${v}" text="a"/>`],
  ['Elemental, an ID', ELEMENTAL, (v) => `<ui-text id="${v}" text="a" nope="b"/>`],
  ['Elemental, an option', ELEMENTAL, (v) => `<ui-text text="a" variant="${v}"/>`],
  ['Elemental, text in an element', ELEMENTAL, (v) => `<ui-button>${v}</ui-button>`],
  ['Elemental, an expression', ELEMENTAL, (v) => `<ui-text text="{ '${v}' '${v}' }"/>`],
  ['Elemental, a function in an expression', ELEMENTAL, (v) => `<ui-text text="{ ${v}() }"/>`],
  ['Elemental, a tag', ELEMENTAL, (v) => `<ui-${v}/>`],
  [
    'Elemental, a key of a script',
    ELEMENTAL,
    (v) =>
      `<ui-row><script type="application/json" slot="children">{${json(v)}: 1}</script></ui-row>`,
  ],
  ['Decision, a screen', DECISION, (v) => json({ screen: v, slots: {} })],
  ['Decision, a slot', DECISION, (v) => json({ screen: 'member', slots: { name: 'a', [v]: 1 } })],
  ['Decision, a value', DECISION, (v) => json({ screen: 'member', slots: { name: 'a', role: v } })],
  [
    'Decision, a field',
    DECISION,
    (v) => json({ screen: 'member', slots: { name: 'a', tags: [{ [v]: 'a' }] } }),
  ],
  ['Decision, a key', DECISION, (v) => json({ screen: 'member', slots: { name: 'a' }, [v]: 1 })],
];

for (const [name, format, write] of LEAKS) {
  Deno.test(`the error names the place and not the text: ${name}`, () => {
    for (const [kind, value] of Object.entries(PRIVATE)) {
      const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
      const parts = [...stream.feed(`<a2ui>${write(value)}</a2ui>`), ...stream.close()];
      const errors = parts.flatMap((part) => part.type === 'error' ? [part.error] : []);
      assertEquals(errors.length, 1, `${kind}: the block has to be rejected`);
      const message = errors[0]!.message.toLowerCase();
      assert(!message.includes(value.toLowerCase()), `${kind}: ${errors[0]!.message}`);
      assert(!message.includes(value.slice(3, 9).toLowerCase()), `${kind}: ${errors[0]!.message}`);
    }
  });
}

Deno.test('an error of an application format gives no secret away', () => {
  const error = new A2uiInferenceError('validation', `Bad value "${PRIVATE.secret}".`, {
    code: 'ACME_BAD_VALUE',
  });
  assert(!error.message.includes(PRIVATE.secret));
  assertEquals(error.code, 'ACME_BAD_VALUE');
});

// --- Running time --------------------------------------------------------------------------------

/** Reads a response one character at a time and returns the milliseconds. */
function timeOf(format: A2uiInferenceFormat, response: string): number {
  const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
  const start = performance.now();
  for (const char of response) stream.feed(char);
  stream.close();
  return performance.now() - start;
}

const LONG: Readonly<Record<string, (length: number) => string>> = {
  'letters after a backtick': (n) => '`' + 'a'.repeat(n),
  'letters after a fence': (n) => '```' + 'a'.repeat(n),
  'spaces after a fence': (n) => '```\n' + ' '.repeat(n),
  'spaces after a block in a fence': (n) => '```\n<a2ui>root = Text("a")</a2ui>' + ' '.repeat(n),
  'backticks': (n) => '`'.repeat(n),
  'opening tags that never complete': (n) => '<a2u'.repeat(n / 4),
  'a block that stays open': (n) => '<a2ui>root = Text("' + 'a'.repeat(n * 3),
};

for (const [name, write] of Object.entries(LONG)) {
  Deno.test(`the time for ${name} grows with the length`, () => {
    timeOf(EXPRESS, write(10_000));
    const short = Math.min(...[1, 2, 3].map(() => timeOf(EXPRESS, write(10_000))));
    const long = Math.min(...[1, 2, 3].map(() => timeOf(EXPRESS, write(80_000))));
    // Eight times the length costs 64 times as much when every character reads the text again.
    assert(long < Math.max(short, 2) * 24, `${short.toFixed(1)} ms, then ${long.toFixed(1)} ms`);
  });
}

Deno.test('many rejected blocks in one chunk keep one history', () => {
  const stream = openA2uiInferenceStream({ format: EXPRESS, afterRejectedBlock: 'continue' });
  const parts = stream.feed('a <a2ui>?</a2ui>'.repeat(5_000));
  const errors = parts.flatMap((part) => part.type === 'error' ? [part.error] : []);
  assertEquals(errors.length, 5_000);
  assertEquals(errors[0]!.partialResults.length, 1);
  assertEquals(errors[4_999]!.partialResults.length, 5_000);
});

// --- Unwrapped responses that stop early ---------------------------------------------------------

Deno.test('an unwrapped Express response that stops early is truncated', () => {
  const cut = (text: string) => {
    const stream = openA2uiInferenceStream({
      format: EXPRESS,
      wrapped: false,
      afterRejectedBlock: 'continue',
    });
    const parts = [...stream.feed(text), ...stream.close()];
    return parts.map((part) => part.type === 'error' ? part.error.code : part.type);
  };
  const responses = [
    's',
    'surface',
    'surface("s")\nroot',
    'surface("s")\nroot = Te',
    'surface("s")\nroot = Text',
    'surface("s")\nroot = Column([a])\na',
    'surface("s")\nroot = Text($/',
    '```',
    '```a2ui',
    '```a2ui\n',
    '```a2ui\nsurface("s")\nroot = Text("Ready")\n',
  ];
  for (const response of responses) {
    assertEquals(cut(response), ['A2UI_STREAM_TRUNCATED'], JSON.stringify(response));
  }
  for (
    const response of [
      'root = Text("Ready")',
      'title = "Ready"\nroot = Text(title)\nother = title',
      'root = Text("Ready")\nisReady = true',
      '```a2ui\nroot = Text("Ready")\n```',
      '`root = Text("Ready")`',
    ]
  ) assertEquals(cut(response), ['a2ui'], JSON.stringify(response));
  assertEquals(cut(''), []);
  assertEquals(cut(' \n'), []);
});

// --- Checks --------------------------------------------------------------------------------------

Deno.test('components without an active catalog are rejected', () => {
  const update = {
    version: '1.0',
    updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text' }] },
  };
  assertEquals(
    errorOf(() => assertClosedCatalogMessages(asMessages(update), [])).code,
    'A2UI_UNKNOWN_CATALOG',
  );
});

Deno.test('a required name that every object inherits is still required', () => {
  const catalog: A2uiCatalogDefinition = {
    catalogId: 'https://acme.example/odd',
    components: { Odd: { name: 'Odd', requiredProps: ['toString'] } },
    functions: { odd: { name: 'odd', returnType: 'void', requiredArgs: ['valueOf'] } },
  };
  const message = {
    version: '1.0',
    createSurface: {
      surfaceId: 's',
      catalogId: catalog.catalogId,
      components: [{ id: 'root', component: 'Odd' }],
    },
  };
  assertEquals(
    errorOf(() => assertClosedCatalogMessages(asMessages(message), [catalog])).code,
    'A2UI_MISSING_PROPERTY',
  );
  const express = createExpressInferenceFormat([catalog]);
  assertEquals(
    errorOf(() => express.compile('root = Odd()')).code,
    'A2UI_EXPRESS_MISSING_REQUIRED_PROP',
  );
  assertEquals(errorOf(() => express.compile('odd()')).code, 'A2UI_EXPRESS_MISSING_ARG');
});
