/** A secret at any place of an agent message: no check passes it on, and no error repeats it. */

import { assert, assertEquals } from '@std/assert';
import {
  type A2uiCatalogDefinition,
  createA2uiSurfaceStore,
  parseAgentToRendererMessage,
} from '../src/a2ui/mod.ts';
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
} from '../src/a2ui/express/mod.ts';
import { assertClosedCatalogMessages } from '../src/a2ui/inference/mod.ts';
import {
  asMessages,
  BASIC,
  CATALOGS,
  errorOf,
  json,
  PRIVATE,
  RESERVED_IDS,
} from './fixtures/a2ui_hostile_input.ts';

const OPEN = 'https://acme.example/open';
/** An open component and an open function, so that a name can stand anywhere. */
const OPEN_CATALOG: A2uiCatalogDefinition = {
  catalogId: OPEN,
  components: { Free: { name: 'Free', checkable: true } },
  functions: { ping: { name: 'ping', returnType: 'any', allowedCallers: 'both' } },
};
const ACTIVE = [...CATALOGS, OPEN_CATALOG];
const SECRETS = [
  PRIVATE.secret,
  PRIVATE.name,
  'ghp_12345678901234567890',
  '-----BEGIN RSA PRIVATE KEY-----',
];

const extensions = { acme: { note: 'a' } };
const PING = { '@call': 'ping', catalogId: OPEN, args: { host: { name: 'a' } } };
const CREATE = {
  version: '1.0',
  createSurface: {
    surfaceId: 's',
    catalogId: BASIC,
    dataModel: { user: { tags: ['a'] } },
    metadata: { extensions },
    components: [
      { id: 'root', component: 'Column', children: ['title', 'list', 'save', 'free'] },
      {
        id: 'title',
        component: 'Text',
        text: 'a',
        '@metadata': { extensions },
        '@accessibility': { label: 'a', description: { '@path': '/a' } },
      },
      { id: 'list', component: 'List', children: { componentId: 'row', path: '/items' } },
      { id: 'row', component: 'Text', text: { '@path': 'name' } },
      {
        id: 'save',
        component: 'Button',
        child: 'title',
        action: { event: { name: 'save', userMessage: 'a', context: { key: 'a' } } },
        '@checks': [{ condition: { '@call': 'required', args: { value: 'a' } }, message: 'a' }],
      },
      { id: 'free', component: 'Free', '@catalogId': OPEN, any: { deep: ['a'] }, call: PING },
    ],
  },
};
const MESSAGES: readonly Readonly<Record<string, unknown>>[] = [
  CREATE,
  {
    version: '1.0',
    updateComponents: { surfaceId: 's', components: [{ id: 'row', component: 'Text', text: 'a' }] },
  },
  { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a/b', value: { c: 'd' } } },
  { version: '1.0', deleteSurface: { surfaceId: 's' } },
  {
    version: '1.0',
    callRendererFunction: { surfaceId: 's', functionCallId: 'c', callFunction: PING },
  },
  { version: '1.0', agentFunctionResponse: { functionCallId: 'c', value: { a: 'b' } } },
  {
    version: '1.0',
    agentFunctionResponse: { functionCallId: 'c', error: { code: 'A', message: 'a' } },
  },
];

/** Returns copies of a value that each have the secret in place of one text or one key. */
function withSecret(value: unknown, secret: string): readonly unknown[] {
  if (typeof value === 'string') return [secret];
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      withSecret(item, secret).map((copy) => value.with(index, copy))
    );
  }
  return Object.entries(value).flatMap(([key, item]) => [
    { ...value, [secret]: item },
    ...withSecret(item, secret).map((copy) => ({ ...value, [key]: copy })),
  ]);
}

Deno.test('no place of an agent message passes a secret on', () => {
  const formats = [createDirectJsonInferenceFormat(ACTIVE), createExpressInferenceFormat(ACTIVE)];
  for (const secret of SECRETS) {
    const holds = (value: unknown): boolean => (json(value) ?? '').includes(secret);
    for (const message of MESSAGES) {
      const copies = withSecret(message, secret);
      assert(copies.length >= 5);
      for (const copy of copies) {
        const parsed = parseAgentToRendererMessage(copy);
        // A wire schema drops what it does not know.
        if (parsed.ok && holds(parsed.value)) {
          const error = errorOf(() => assertClosedCatalogMessages([parsed.value], ACTIVE));
          assert(!holds(error.message), json(copy));
          for (const format of formats) {
            let source: string;
            try {
              source = format.decompile!([parsed.value]);
            } catch {
              continue;
            }
            assert(!errorOf(() => format.compile(source)).message.includes(secret), source);
          }
        }

        const seen: unknown[] = [];
        const store = createA2uiSurfaceStore({
          catalogs: ACTIVE,
          onCallRendererFunction: (call) => seen.push(call),
          onAgentFunctionResponse: (response) => seen.push(response),
        });
        if (message !== CREATE) assert(store.processMessage(CREATE).ok);
        store.subscribe((surfaceId, state) => {
          seen.push(surfaceId, state, [...state?.components ?? []]);
        });
        const { errors } = store.processBatch!([copy]);
        assert(!holds(seen), `the store accepts ${json(copy)}`);
        assert(!holds(errors), `an error repeats ${json(copy)}`);
      }
    }
  }
});

Deno.test('the ID of a surface or of a call cannot be a secret', () => {
  for (const id of SECRETS) {
    const call = { functionCallId: id, callFunction: PING };
    for (
      const message of [
        { ...CREATE, createSurface: { ...CREATE.createSurface, surfaceId: id } },
        { version: '1.0', deleteSurface: { surfaceId: id } },
        { version: '1.0', callRendererFunction: call },
        { version: '1.0', callRendererFunction: { ...call, functionCallId: 'c', surfaceId: id } },
        { version: '1.0', agentFunctionResponse: { functionCallId: id, value: 1 } },
      ]
    ) {
      const error = errorOf(() => assertClosedCatalogMessages(asMessages(message), ACTIVE));
      assertEquals(error.code, 'A2UI_SECRET', json(message));
    }
    const store = createA2uiSurfaceStore({ catalogs: ACTIVE });
    const { rendererFunctionResponse } = store.executeRendererFunctionCall(call);
    assert('error' in rendererFunctionResponse);
    assertEquals(rendererFunctionResponse.error?.code, 'INVALID_FUNCTION_CALL');
    assert(!json(rendererFunctionResponse).includes(id));
  }
});

Deno.test('a store without the secret guard keeps the IDs of its messages', () => {
  const id = PRIVATE.secret;
  const store = createA2uiSurfaceStore({ catalogs: ACTIVE, enforceSecretGuard: false });
  assert(store.processMessage({ ...CREATE, createSurface: { surfaceId: id } }).ok);
  assertEquals(store.listSurfaces(), [id]);
  const call = { functionCallId: id, callFunction: { ...PING, '@call': 'unknown' } };
  const { rendererFunctionResponse } = store.executeRendererFunctionCall(call);
  assertEquals(rendererFunctionResponse.functionCallId, id);
});

Deno.test('a store without the secret guard still rejects a prototype key as an ID', () => {
  const store = createA2uiSurfaceStore({ catalogs: ACTIVE, enforceSecretGuard: false });
  for (const id of RESERVED_IDS) {
    const { ok, errors } = store.processMessage({ ...CREATE, createSurface: { surfaceId: id } });
    assertEquals([ok, errors[0]!.error], [false, {
      code: 'VALIDATION_FAILED',
      surfaceId: 'unknown',
      path: '/createSurface/surfaceId',
      message: '"createSurface.surfaceId" must not be a prototype key.',
    }]);
    const call = { functionCallId: id, callFunction: PING };
    const { rendererFunctionResponse } = store.executeRendererFunctionCall(call);
    assertEquals(rendererFunctionResponse.functionCallId, 'unknown');
    assert('error' in rendererFunctionResponse);
  }
  assertEquals(store.listSurfaces(), []);
});
