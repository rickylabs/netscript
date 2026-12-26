/** The decompiler writes a source that compiles back to the same messages, or it says why not. */

import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiFunctionCall,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
} from '../src/a2ui/mod.ts';
import {
  compileExpress,
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
  decompileToExpress,
  ExpressCatalogError,
  ExpressValidationError,
} from '../src/a2ui/express/mod.ts';
import { withAbsentKeys } from './fixtures/a2ui_hostile_input.ts';

const OPS = 'https://acme.example/ops';
const OPS_CATALOG: A2uiCatalogDefinition = {
  catalogId: OPS,
  components: {
    Text: { name: 'Text', properties: { value: { type: 'string' }, tone: { type: 'string' } } },
    Gauge: {
      name: 'Gauge',
      properties: {
        id2: { type: 'string' },
        rows: { type: 'array' },
        meta: { type: 'object' },
        level: { type: 'number' },
      },
    },
  },
  functions: {
    ping: { name: 'ping', returnType: 'void', allowedCallers: 'both', argOrder: ['host'] },
  },
};
const CATALOGS = [BASIC_CATALOG_DEFINITION, OPS_CATALOG];

const create = (
  components: readonly A2uiComponentNode[],
  rest: Record<string, unknown> = {},
): AgentToRendererMessage => ({
  version: '1.0',
  createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID, components, ...rest },
});

const ROUND_TRIPS: Readonly<Record<string, readonly AgentToRendererMessage[]>> = {
  'component IDs that are reserved words': [create([
    { id: 'root', component: 'Column', children: ['true', '_', 'null', '_true'] },
    { id: 'true', component: 'Text', text: 'a' },
    { id: '_', component: 'Text', text: 'b' },
    { id: 'null', component: 'Text', text: 'c' },
    { id: '_true', component: 'Text', text: 'd' },
  ])],
  'strings with quotes, line breaks, tags and separators': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c', 'd', 'e'] },
    { id: 'a', component: 'Text', text: 'say "hi" \\ </a2ui> <a2ui>' },
    { id: 'b', component: 'Text', text: '\n  leading and trailing \n' },
    { id: 'c', component: 'Text', text: '"""' },
    { id: 'd', component: 'Text', text: '\u2028\u0000\t💡' },
    { id: 'e', component: 'Text', text: '' },
  ])],
  'text that looks like the notation': [create([
    { id: 'root', component: 'Column', children: ['a', 'b'] },
    { id: 'a', component: 'Text', text: '$/user/name' },
    { id: 'b', component: 'Text', text: '?required -- # // /* root' },
  ])],
  'every envelope value': [create([
    {
      id: 'root',
      component: 'TextField',
      label: 'Name',
      value: { '@path': '/name' },
      '@checks': [
        {
          condition: { '@call': 'required', args: { value: { '@path': '/name' } } },
          message: 'Enter a name',
        },
        {
          condition: {
            '@call': 'length',
            args: { value: { '@path': '/other' }, max: 5 },
          },
          message: 'Too long',
        },
      ],
      '@metadata': { extensions: { acme: { a: [1, null, true] } } },
      '@accessibility': { label: { '@path': '/a11y' }, description: 'Full name' },
    },
  ], {
    sendDataModel: true,
    dataModel: { name: '', isValid: false, list: [1, [2], { deep: null }], empty: {} },
    metadata: { extensions: { acme: {} } },
  })],
  'actions with an event, a message and a call': [create([
    { id: 'root', component: 'Row', children: ['a', 'b', 'c'] },
    {
      id: 'a',
      component: 'Button',
      child: 'label',
      action: {
        event: {
          name: 'save',
          userMessage: { '@path': '/note' },
          context: { 'a b': { '@path': '/x' }, n: -1.5e-7 },
        },
      },
    },
    { id: 'b', component: 'Button', child: 'label', action: { event: { name: 'go' } } },
    {
      id: 'c',
      component: 'Button',
      child: 'label',
      action: { functionCall: { '@call': 'openUrl', args: { url: 'https://acme.example' } } },
    },
    { id: 'label', component: 'Text', text: 'Go' },
  ])],
  'a list with a template and nested calls': [create([
    { id: 'root', component: 'List', children: { componentId: 'row', path: '/items' } },
    {
      id: 'row',
      component: 'Text',
      text: {
        '@call': 'formatNumber',
        args: { value: { '@call': '@index', args: { offset: 1 } }, grouping: true },
      },
    },
  ], { dataModel: { items: [{ a: 1 }] } })],
  'paths with characters that a path token cannot hold': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
    { id: 'a', component: 'Text', text: { '@path': '/a b/~1c/~0d' } },
    { id: 'b', component: 'Text', text: { '@path': '/' } },
    { id: 'c', component: 'Text', text: { '@path': '/items/0/größe' } },
  ])],
  'components and functions of two catalogs': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
    { id: 'a', component: 'Text', text: 'basic' },
    { id: 'b', component: 'Text', '@catalogId': OPS, tone: 'calm' },
    { id: 'c', component: 'Gauge', '@catalogId': OPS, rows: [{ event: 'x' }], level: 0 },
  ])],
  'an update of the root and a deletion': [
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's',
        components: [{ id: 'root', component: 'Text', text: 'new' }],
      },
    },
    { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a/b', value: null } },
    { version: '1.0', deleteSurface: { surfaceId: 'old' } },
  ],
  'renderer calls with IDs': [
    {
      version: '1.0',
      callRendererFunction: {
        functionCallId: 'fc-1',
        callFunction: { '@call': 'ping', catalogId: OPS, args: { host: 'a' } },
      },
    },
    {
      version: '1.0',
      callRendererFunction: {
        functionCallId: 'mine',
        callFunction: {
          '@call': 'formatNumber',
          catalogId: A2UI_BASIC_CATALOG_ID,
          args: { value: 1 },
        },
      },
    },
  ],
};

/** Adds the catalog IDs that the compiler writes out when several catalogs are active. */
const sameEffect = (messages: readonly AgentToRendererMessage[], catalogs = CATALOGS) => {
  const source = decompileToExpress(messages, catalogs);
  const compiled = compileExpress(source, catalogs);
  assertEquals(decompileToExpress(compiled, catalogs), source);
  return compiled;
};

for (const [name, messages] of Object.entries(ROUND_TRIPS)) {
  Deno.test(`round trip: ${name}`, () => {
    const usesOps = JSON.stringify(messages).includes(OPS);
    const catalogs = usesOps ? CATALOGS : [BASIC_CATALOG_DEFINITION];
    assertEquals(sameEffect(messages, catalogs), messages);
    assertEquals(sameEffect(withAbsentKeys(messages), catalogs), messages);
    // The source is safe inside the tags of a response.
    const format = createExpressInferenceFormat(catalogs);
    const source = format.decompile!(messages);
    assertEquals(format.createBlockScanner!().scan(`${source}</a2ui>`), source.length);
    assertEquals(format.isComplete!(source), true);
    const json = createDirectJsonInferenceFormat(catalogs);
    assertEquals(json.compile(json.decompile!(messages)), messages);
  });
}

Deno.test('an update without a known catalog names the catalog of each component', () => {
  const update: AgentToRendererMessage = {
    version: '1.0',
    updateComponents: {
      surfaceId: 's',
      components: [{ id: 'a', component: 'Text', '@catalogId': OPS, tone: 'calm' }],
    },
  };
  assertEquals(sameEffect([update]), [update]);
  const named = compileExpress(
    `surface("s", catalogId="${OPS}", update=true)\na = Text("x")`,
    CATALOGS,
  );
  assertEquals(named, [{
    version: '1.0',
    updateComponents: {
      surfaceId: 's',
      components: [{ id: 'a', component: 'Text', '@catalogId': OPS, value: 'x' }],
    },
  }]);
  const ambiguous: AgentToRendererMessage = {
    version: '1.0',
    updateComponents: { surfaceId: 's', components: [{ id: 'a', component: 'Text', text: 'x' }] },
  };
  assertThrows(() => decompileToExpress([ambiguous], CATALOGS), ExpressCatalogError);
});

Deno.test('the options of the compiler apply to the decompiler', () => {
  const format = createExpressInferenceFormat(CATALOGS, {
    defaultCatalogId: OPS,
    functionCallIdPrefix: 'call',
  });
  const source = 'surface("s")\nroot = Gauge(_, _, _, 1)\nping("a")';
  const messages = format.compile(source);
  assertEquals(format.decompile!(messages), source);
});

Deno.test('what Express cannot say is an error, not a different screen', () => {
  const cases: readonly AgentToRendererMessage[] = [
    {
      version: '1.0',
      agentFunctionResponse: { functionCallId: 'a', value: 1 },
    } as unknown as AgentToRendererMessage,
    create([{ id: 'root', component: 'Text', text: 'a', onclick: 'x' }]),
    create([{ id: 'root', component: 'Unknown' }]),
    create([{
      id: 'root',
      component: 'CheckBox',
      label: 'A',
      value: true,
      '@checks': [{ condition: { '@path': '/isValid' }, message: 'Not valid' }],
    }]),
    create([{
      id: 'root',
      component: 'CheckBox',
      label: 'A',
      value: true,
      '@checks': [{
        condition: { '@call': 'required', level: 1 } as A2uiFunctionCall,
        message: 'a',
      }],
    }]),
    create([{ id: 'root', component: 'Text', text: { '@call': 'unknown', args: {} } }]),
  ];
  for (const message of cases) {
    const error = assertThrows(() => decompileToExpress([message]));
    assertEquals(
      error instanceof ExpressValidationError || error instanceof ExpressCatalogError,
      true,
      String(error),
    );
  }
});

Deno.test('messages past a limit of the compiler are errors', () => {
  const write = (levels: number): AgentToRendererMessage => {
    let value: unknown = 1;
    for (let level = 0; level < levels; level++) value = [value];
    return { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a', value } };
  };
  assertEquals(compileExpress(decompileToExpress([write(60)])), [write(60)]);
  const surfaceId = 'a'.repeat(9_000);
  const updates = Array.from({ length: 3_000 }, (_, value): AgentToRendererMessage => ({
    version: '1.0',
    updateDataModel: { surfaceId, path: '/a', value },
  }));
  for (const messages of [[write(80)], [write(20_000)], updates]) {
    const error = assertThrows(() => decompileToExpress(messages), ExpressValidationError);
    assertEquals(error.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');
  }
});

Deno.test('the examples of a prompt use the notation of the format', () => {
  const messages = ROUND_TRIPS['a list with a template and nested calls']!;
  const express = createExpressInferenceFormat([BASIC_CATALOG_DEFINITION]);
  assertStringIncludes(express.promptSnippet([messages]), 'root = List(_template($/items, row))');
  const json = createDirectJsonInferenceFormat([BASIC_CATALOG_DEFINITION]);
  assertStringIncludes(json.promptSnippet([messages]), '"componentId": "row"');
});

Deno.test('a renderer call that names a surface has no notation', () => {
  const message: AgentToRendererMessage = {
    version: '1.0',
    callRendererFunction: {
      surfaceId: 's',
      functionCallId: 'fc-1',
      callFunction: { '@call': 'ping', catalogId: OPS },
    },
  };
  assertThrows(() => decompileToExpress([message], CATALOGS), ExpressValidationError);
});
