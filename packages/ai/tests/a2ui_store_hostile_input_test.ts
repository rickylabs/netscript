/**
 * Hostile input for the surface store, the data model and the messages of a renderer: secrets below
 * a sensitive name, reserved IDs, deep nesting, and private text that an error could repeat.
 */

import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  type A2uiSurfaceStore,
  applyDataModelUpdate,
  assertNoUnredactedSecrets,
  createA2uiSurfaceStore,
  parseAgentToRendererMessage,
  parseRendererToAgentMessage,
} from '../src/a2ui/mod.ts';
import { createDirectJsonInferenceFormat } from '../src/a2ui/express/mod.ts';
import {
  assertClosedCatalogMessages,
  defineA2uiInferenceFormat,
} from '../src/a2ui/inference/mod.ts';
import {
  asMessages,
  BASIC,
  CATALOGS,
  errorOf,
  json,
  nest,
  PRIVATE,
  RESERVED_IDS,
  surface,
} from './fixtures/a2ui_hostile_input.ts';

const DIRECT_JSON = createDirectJsonInferenceFormat(CATALOGS);
const TEXT = { id: 'root', component: 'Text', text: 'a' };

const write = (path: string, value: unknown) => ({
  version: '1.0',
  updateDataModel: { surfaceId: 's', path, value },
});

function storeWithSurface(): A2uiSurfaceStore {
  const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
  assert(store.processMessage(surface(TEXT)).ok);
  return store;
}

// --- Secrets -------------------------------------------------------------------------------------

for (
  const path of [
    `/${PRIVATE.secret}/a`,
    `/${PRIVATE.name}/a/b`,
    `/a/${PRIVATE.name}`,
    '/password/nested',
    '/user/apiKey/0/value',
  ]
) {
  Deno.test(`a data update cannot place a secret at ${path.replace(/sk-\w+/, 'sk')}`, () => {
    const message = write(path, 'hunter2');
    const error = errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
    assertEquals(error.code, 'A2UI_SECRET');
    assertEquals(errorOf(() => DIRECT_JSON.compile(json(message))).code, 'A2UI_SECRET');
    assert(!storeWithSurface().processMessage(message).ok);
  });
}

Deno.test('a data update below ordinary names passes', () => {
  for (const path of ['/user/name', '/rows/0/title', '/tokens/0/label', '/', '']) {
    const value = path === '/' || path === '' ? { a: 1 } : 'Ada';
    assertClosedCatalogMessages(asMessages(write(path, value)), CATALOGS);
  }
});

const CREDENTIALS: readonly string[] = [
  PRIVATE.name,
  PRIVATE.secret,
  `ghp_${'a1'.repeat(12)}`,
  `eyJ${'a1'.repeat(8)}.eyJ${'b2'.repeat(8)}.${'c3'.repeat(8)}`,
  `Bearer ${'a1'.repeat(12)}`,
  ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' '),
];

Deno.test('a credential is a secret after every mark, and an ordinary path is not', () => {
  const texts = [
    '/',
    '?',
    '#',
    '&',
    ';',
    '|',
    '<',
    '>',
    '@',
    '`',
    '*',
    '.',
    '!',
    '~',
    '%',
    '\\',
    '\n',
  ];
  for (const secret of CREDENTIALS) {
    for (const mark of texts) {
      const text = `https://acme.example${mark}${secret}${mark}a`;
      assertThrows(() => assertNoUnredactedSecrets({ text }), Error, 'secret', mark);
    }
  }
  assertNoUnredactedSecrets({
    link: 'https://acme.example/sk-slovakia-travel-guide-2026',
    file: 'desk-0123456789abcdefghijABCDEFGHIJ',
    text: 'A bearer of good news, and a disk-usage-report-of-the-year.',
  });
});

Deno.test('the time to look for a credential grows with the length of a text', () => {
  const parts = [
    '-eyJ',
    '.eyJ',
    '-sk-',
    '/sk-a',
    ' Bearer',
    'Bearer ',
    '-----BEGIN ',
    '-ghp_',
    'xoxb-',
  ];
  for (const part of parts) {
    const text = part.repeat(Math.ceil(400_000 / part.length));
    const start = performance.now();
    try {
      assertNoUnredactedSecrets({ text });
    } catch {
      // Whether the text holds a credential does not matter here.
    }
    const elapsed = performance.now() - start;
    assert(elapsed < 1_000, `${part}: ${elapsed.toFixed(0)} ms`);
  }
});

Deno.test('an update cannot change a handle that the same messages wrote', () => {
  const handle = { kind: 'redacted-secret', present: true };
  const create = {
    version: '1.0',
    createSurface: { surfaceId: 's', catalogId: BASIC, dataModel: { key: handle } },
  };
  const remove = { version: '1.0', deleteSurface: { surfaceId: 's' } };
  for (
    const messages of [
      [create, write('/key/extra', 'a')],
      [write('/key', handle), write('/key/extra', 'a')],
      [write('/rows', [{ key: handle }]), write('/rows/0/key/extra', 'a')],
      [write('/', { key: handle }), write('/key/present', false)],
    ]
  ) {
    const error = errorOf(() => assertClosedCatalogMessages(asMessages(...messages), CATALOGS));
    assertEquals(error.code, 'A2UI_SECRET');
    assertEquals(errorOf(() => DIRECT_JSON.compile(json(messages))).code, 'A2UI_SECRET');
  }
  for (
    const messages of [
      [create, write('/key', null), write('/key/extra', 'a')],
      [create, write('/key', { ...handle, present: false })],
      [create, remove, write('/key/extra', 'a')],
      [write('/rows/7', 'a'), write('/rows/x', 'a')],
    ]
  ) assertClosedCatalogMessages(asMessages(...messages), CATALOGS);
});

// --- Reserved IDs --------------------------------------------------------------------------------

for (const id of RESERVED_IDS) {
  Deno.test(`no check accepts the component ID ${id}`, () => {
    const message = surface({ ...TEXT, id });
    const error = errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
    assertEquals(error.code, 'A2UI_FORBIDDEN_KEY');
    const format = defineA2uiInferenceFormat({
      name: 'acme',
      catalogs: CATALOGS,
      promptSnippet: () => 'Write JSON.',
      compile: () => asMessages(message),
      decompile: () => '',
    });
    errorOf(() => format.compile('a'));
    assert(!createA2uiSurfaceStore({ catalogs: CATALOGS }).processMessage(message).ok);
  });

  Deno.test(`no message of a renderer accepts the ID ${id}`, () => {
    const action = {
      name: 'save',
      surfaceId: 's',
      sourceComponentId: 'root',
      timestamp: '2026-01-01T00:00:00Z',
      context: {},
    };
    const call = {
      surfaceId: 's',
      functionCallId: 'c',
      callFunction: { '@call': 'load', catalogId: BASIC },
    };
    const messages: readonly Readonly<Record<string, unknown>>[] = [
      { action: { ...action, surfaceId: id } },
      { action: { ...action, sourceComponentId: id } },
      { callAgentFunction: { ...call, surfaceId: id } },
      { callAgentFunction: { ...call, functionCallId: id } },
      { rendererFunctionResponse: { functionCallId: id, value: 1 } },
      { error: { code: 'VALIDATION_FAILED', surfaceId: id, path: '/', message: 'a' } },
      { error: { code: 'ACME', surfaceId: id, message: 'a' } },
      { error: { code: 'ACME', functionCallId: id, message: 'a' } },
    ];
    assert(parseRendererToAgentMessage({ version: '1.0', action }).ok);
    assert(parseRendererToAgentMessage({ version: '1.0', callAgentFunction: call }).ok);
    for (const message of messages) {
      assert(!parseRendererToAgentMessage({ version: '1.0', ...message }).ok, json(message));
    }
  });

  Deno.test(`the store answers a message for the surface ${id} with a readable error`, () => {
    const { errors } = createA2uiSurfaceStore().processMessage({
      version: '1.0',
      deleteSurface: { surfaceId: id },
    });
    assert(parseRendererToAgentMessage(errors[0]).ok);
  });
}

Deno.test('a function call of the agent rejects a reserved ID', () => {
  for (const functionCallId of RESERVED_IDS) {
    const callFunction = { '@call': 'required', catalogId: BASIC, args: { value: 'a' } };
    for (
      const message of [
        { version: '1.0', callRendererFunction: { functionCallId, callFunction } },
        { version: '1.0', agentFunctionResponse: { functionCallId, value: 1 } },
      ]
    ) {
      assert(!parseAgentToRendererMessage(message).ok);
      const error = errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
      assertEquals(error.code, 'A2UI_FORBIDDEN_KEY');
    }
  }
});

Deno.test('the data of a renderer message holds no reserved key', () => {
  for (const key of RESERVED_IDS) {
    const data: unknown = JSON.parse(`{ "a": [{ "${key}": 1 }] }`);
    const action = {
      name: 'save',
      surfaceId: 's',
      sourceComponentId: 'root',
      timestamp: '2026-01-01T00:00:00Z',
      context: data,
    };
    for (
      const message of [
        { action },
        { rendererFunctionResponse: { functionCallId: 'c', value: data } },
        { error: { code: 'ACME', surfaceId: 's', message: 'a', details: data } },
      ]
    ) assert(!parseRendererToAgentMessage({ version: '1.0', ...message }).ok, json(message));
  }
});

Deno.test('a deletion below an empty list entry changes nothing', () => {
  assertEquals(applyDataModelUpdate({ list: [null] }, '/list/0/a', null), { list: [null] });
  assertEquals(applyDataModelUpdate({ list: [null] }, '/list/0/a', 1), { list: [{ a: 1 }] });
});

// --- Nesting -------------------------------------------------------------------------------------

const asMap = (inner: unknown) => ({ a: inner });

Deno.test('the store and the formats share one limit for the data of a surface', () => {
  for (const depth of [100, 101, 103, 106]) {
    const messages = {
      'initial data': {
        version: '1.0',
        createSurface: { surfaceId: 'new', catalogId: BASIC, dataModel: nest(depth, asMap) },
      },
      'the whole model': write('/', nest(depth, asMap)),
      'a part': write('/a/b', nest(depth - 2, asMap)),
      'a long path': write('/a'.repeat(depth), 1),
      'a component': {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [{ ...TEXT, component: 'ChoicePicker', options: [], x: nest(depth, asMap) }],
        },
      },
    };
    for (const [name, message] of Object.entries(messages)) {
      const isAllowed = depth === 100 && name !== 'a component';
      assertEquals(storeWithSurface().processMessage(message).ok, isAllowed, `${name}, ${depth}`);
      if (isAllowed) assertClosedCatalogMessages(asMessages(message), CATALOGS);
      else errorOf(() => assertClosedCatalogMessages(asMessages(message), CATALOGS));
    }
  }
});

Deno.test('data of 20,000 levels is an error and no stack overflow', () => {
  for (const path of [undefined, '/', '/a/b']) {
    const error = assertThrows(() => applyDataModelUpdate({}, path, nest(20_000, asMap)), Error);
    assert(error.message.includes('deeper than 100 levels'), error.message);
  }
});

// --- Errors never repeat private text ------------------------------------------------------------

const LEAKS: Readonly<Record<string, (value: string) => readonly unknown[]>> = {
  'a data path with a wrong index': (v) => [write('/rows', [1]), write(`/rows/${v}`, 1)],
  'a data path with a wrong escape': (v) => [write(`/${v}~9/a`, 1)],
  'a data path below a sensitive name': (v) => [write(`/${v}/password`, 'hunter2')],
  'a data key above a secret': (v) => [write('/a', { [v]: { token: 'hunter2' } })],
  'a data key in a new surface': (v) => [{
    version: '1.0',
    createSurface: { surfaceId: 'n', catalogId: BASIC, dataModel: { [v]: { token: 'hunter2' } } },
  }],
  'a data key next to a handle': (v) => [write('/a', { [v]: { kind: 'redacted-secret', x: 1 } })],
  'a component property': (v) => [surface({ ...TEXT, [v]: { token: 'hunter2' } })],
  'a property of a message': (v) => [{
    version: '1.0',
    deleteSurface: { surfaceId: 's', [v]: 1 },
  }],
  'a component name': (v) => [surface({ id: 'root', component: v })],
  'a component ID': (v) => [surface({ id: v, component: 'Button' })],
  'a component without a catalog': (v) => [{
    version: '1.0',
    createSurface: { surfaceId: 'n', components: [{ id: v, component: 'Text', text: 'a' }] },
  }],
  'a catalog': (v) => [surface({ ...TEXT, '@catalogId': v })],
  'the catalog of a surface': (v) => [{
    version: '1.0',
    createSurface: { surfaceId: 'n', catalogId: v },
  }],
  'a parent that allows no such child': (v) => [
    surface({ id: 'root', component: 'Tabs', tabs: [{ title: 'a', child: v }] }, {
      id: v,
      component: v,
    }),
  ],
  'the catalog of a call': (v) => [{
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'c',
      callFunction: { '@call': 'required', catalogId: v },
    },
  }],
  'the name of a call': (v) => [{
    version: '1.0',
    callRendererFunction: { functionCallId: 'c', callFunction: { '@call': v, catalogId: BASIC } },
  }],
};

const LONG_NAME = `Ada_4711_private_${'x'.repeat(60)}`;

for (const [name, messagesOf] of Object.entries(LEAKS)) {
  Deno.test(`an error of the store names the place and not the text: ${name}`, () => {
    for (const value of [...Object.values(PRIVATE), LONG_NAME]) {
      const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
      const messages = messagesOf(value);
      if (!json(messages).includes('createSurface')) store.processMessage(surface(TEXT));
      const { ok, errors } = store.processMessages(messages);
      assert(!ok, `${value} has to be rejected`);
      assert(!json(errors).toLowerCase().includes(value.toLowerCase()), json(errors));
    }
  });
}

Deno.test('an error of a function names the place and not the text', () => {
  const store = storeWithSurface();
  for (const value of [...Object.values(PRIVATE), LONG_NAME]) {
    for (
      const call of [
        { '@call': value },
        { '@call': value, catalogId: value },
        { '@call': 'required', catalogId: value },
        { '@call': `@${value}` },
      ]
    ) {
      const error = assertThrows(() => store.evaluateDynamicValue('s', call), Error);
      assert(!error.message.includes(value), error.message);
    }
  }
  for (const name of [PRIVATE.name, LONG_NAME]) {
    const call = { '@call': 'formatString', args: { value: '${' + name + '(a: 1)}' } };
    const error = assertThrows(() => store.evaluateDynamicValue('s', call), Error);
    assert(!error.message.includes(name), error.message);
  }
});

Deno.test('an error keeps the names that help to find the mistake', () => {
  const store = storeWithSurface();
  const messageOf = (message: unknown) => {
    const { error } = store.processMessage(message).errors[0]!;
    return `${error.message} ${'path' in error ? error.path : ''}`;
  };
  assert(messageOf(write('/user/password', 'hunter2')).includes('/user/password'));
  assert(messageOf(write('/rows/0/password', 'hunter2')).endsWith('/rows/0/password'));
  assert(messageOf(surface({ ...TEXT, component: 'Txt' })).length > 0);
});
