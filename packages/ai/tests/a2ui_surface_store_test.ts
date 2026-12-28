import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  applyDataModelUpdate,
  createA2uiSurfaceStore,
  decodeJsonPointerSegment,
  encodeJsonPointerSegment,
  parseJsonPointer,
  resolveJsonPointer,
} from '../src/a2ui/mod.ts';

const CUSTOM_CATALOG_ID = 'https://netscript.dev/a2ui/test-custom/v1.0/catalog.json';

const CUSTOM_CATALOG: A2uiCatalogDefinition = {
  catalogId: CUSTOM_CATALOG_ID,
  components: {
    MetricTile: {
      name: 'MetricTile',
      requiredProps: ['value'],
      allowedParents: ['Row', 'Column'],
    },
    StrictList: {
      name: 'StrictList',
      requiredProps: ['children'],
      allowedChildren: ['MetricTile'],
    },
  },
  functions: {
    double: { name: 'double', returnType: 'number', requiredArgs: ['n'], allowedCallers: 'both' },
  },
};

Deno.test('RFC 6901 JSON Pointer handles ~0/~1/~01 escaping, nested scopes, null deletion, and blocks prototype segments', () => {
  assertEquals(decodeJsonPointerSegment('a~1b~0c'), 'a/b~c');
  assertEquals(decodeJsonPointerSegment('~01'), '~1');
  assertEquals(encodeJsonPointerSegment('a/b~c'), 'a~1b~0c');

  const model = {
    'a/b': { 'c~d': 42 },
    groups: [
      {
        groupName: 'Primary',
        items: [{ title: 'Alpha' }, { title: 'Beta' }],
      },
    ],
  };

  assertEquals(resolveJsonPointer(model, '/a~1b/c~0d'), 42);
  // Nested template scope resolves innermost item property AND falls back to outer scope property
  const scopes = [
    { basePath: '/groups/0', index: 0 },
    { basePath: '/groups/0/items/1', index: 1 },
  ];
  assertEquals(resolveJsonPointer(model, 'title', scopes), 'Beta');
  assertEquals(resolveJsonPointer(model, 'groupName', scopes), 'Primary');

  // Explicit null deletes key & array entry, and resets root when path is '/'
  const afterKeyDelete = applyDataModelUpdate({ a: 1, b: 2 }, '/b', null);
  assertEquals(afterKeyDelete, { a: 1 });
  assertEquals('b' in afterKeyDelete, false);

  const afterArrayDelete = applyDataModelUpdate({ list: ['x', 'y', 'z'] }, '/list/1', null);
  assertEquals(afterArrayDelete, { list: ['x', 'z'] });

  assertEquals(applyDataModelUpdate({ a: 1 }, '/', null), {});

  // Bounded array append (idx === length or "-") allowed; sparse index DoS rejected (B5)
  assertEquals(applyDataModelUpdate({ list: ['a'] }, '/list/1', 'b'), { list: ['a', 'b'] });
  assertEquals(applyDataModelUpdate({ list: ['a'] }, '/list/-', 'b'), { list: ['a', 'b'] });
  assertThrows(() => applyDataModelUpdate({ list: ['a'] }, '/list/50000000', 'boom'));
  assertThrows(() => applyDataModelUpdate({ list: ['a'] }, '/list/5/nested', 'boom'));

  // Empty relative pointer resolves to innermost scope item
  assertEquals(resolveJsonPointer(model, '', scopes), { title: 'Beta' });

  // Prototype-pollution segments rejected
  assertThrows(() => parseJsonPointer('/__proto__/polluted'));
  assertThrows(() => parseJsonPointer('/constructor/prototype'));
  assertThrows(() => parseJsonPointer('/bad~2escape'));
});

Deno.test('A2uiSurfaceStore handles delayed root arrival, forward child refs, and topology constraints', () => {
  const store = createA2uiSurfaceStore({ catalogs: [CUSTOM_CATALOG] });

  // 1. Create empty surface without root yet
  const r1 = store.processMessage({
    version: '1.0',
    createSurface: { surfaceId: 's-delay', catalogId: A2UI_BASIC_CATALOG_ID },
  });
  assert(r1.ok);
  assertEquals(store.getSurface('s-delay')?.isRootReady, false);

  // 2. Send child-referencing container before referenced child arrives (forward reference)
  const r2 = store.processMessage({
    version: '1.0',
    updateComponents: {
      surfaceId: 's-delay',
      components: [
        { id: 'hdr', component: 'Row', children: ['metric1'] },
      ],
    },
  });
  assert(r2.ok);
  assertEquals(store.getSurface('s-delay')?.isRootReady, false);

  // 3. Deliver delayed root AND forward-referenced @catalogId component
  const r3 = store.processMessage({
    version: '1.0',
    updateComponents: {
      surfaceId: 's-delay',
      components: [
        { id: 'root', component: 'Card', child: 'hdr' },
        { id: 'metric1', component: 'MetricTile', '@catalogId': CUSTOM_CATALOG_ID, value: '99%' },
      ],
    },
  });
  assert(r3.ok);
  assertEquals(store.getSurface('s-delay')?.isRootReady, true);
  assertEquals(store.getSurface('s-delay')?.components.size, 3);

  // 4. Topology violations emit UNALLOWED_CHILD atomically (B1): invalid state is NOT committed,
  //    and subsequent valid updates continue to succeed cleanly.
  const r4 = store.processMessage({
    version: '1.0',
    updateComponents: {
      surfaceId: 's-delay',
      components: [
        {
          id: 'badList',
          component: 'StrictList',
          '@catalogId': CUSTOM_CATALOG_ID,
          children: ['badChild'],
        },
        { id: 'badChild', component: 'Text', text: 'Not a MetricTile' },
        { id: 'okSibling', component: 'Text', text: 'Should roll back too' },
      ],
    },
  });
  assertEquals(r4.ok, false);
  assert(r4.errors.some((e) => e.error.code === 'UNALLOWED_CHILD'));
  assertEquals(store.getSurface('s-delay')?.components.has('badList'), false);
  assertEquals(store.getSurface('s-delay')?.components.has('okSibling'), false);
  assertEquals(store.getSurface('s-delay')?.components.size, 3);

  // Subsequent valid update succeeds without stale topology failure
  const r5 = store.processMessage({
    version: '1.0',
    updateComponents: {
      surfaceId: 's-delay',
      components: [{ id: 'laterOk', component: 'Text', text: 'Healthy', variant: 'body' }],
    },
  });
  assert(r5.ok);
  assertEquals(store.getSurface('s-delay')?.components.size, 4);

  // Declared enum prop validation (Text.variant rejects 'h1') and prototype component names rejected (B4)
  assertEquals(
    store.processMessage({
      version: '1.0',
      updateComponents: {
        surfaceId: 's-delay',
        components: [{ id: 'badVar', component: 'Text', text: 'Hi', variant: 'h1' }],
      },
    }).ok,
    false,
  );
  for (const protoName of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    assertEquals(
      store.processMessage({
        version: '1.0',
        updateComponents: {
          surfaceId: 's-delay',
          components: [{ id: 'p1', component: protoName }],
        },
      }).ok,
      false,
      `Prototype name "${protoName}" must be rejected`,
    );
  }
});

Deno.test('A2uiSurfaceStore enforces multi-catalog resolution, missing-catalog errors, null delete, and lifecycle', () => {
  const notifications: string[] = [];
  const store = createA2uiSurfaceStore({
    catalogs: [CUSTOM_CATALOG],
    customFunctions: {
      [CUSTOM_CATALOG_ID]: {
        double: (args) => Number(args.n) * 2,
      },
    },
  });
  const unsubscribe = store.subscribe((id, state) => {
    notifications.push(`${id}:${state ? 'up' : 'deleted'}`);
  });

  // Surface with NO default catalogId: component without @catalogId MUST emit UNKNOWN_CATALOG
  // AND atomically NOT create the surface (B1)
  const rNoCat = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 's-nocat',
      components: [{ id: 'root', component: 'Text', text: 'Hello' }],
    },
  });
  assertEquals(rNoCat.ok, false);
  assertEquals(rNoCat.errors[0]?.error.code, 'UNKNOWN_CATALOG');
  assertEquals(store.getSurface('s-nocat'), undefined);

  // Create surface cleanly with initial dataModel, verify deep-clone immutability
  const callerData = { nested: { count: 1 } };
  assert(
    store.processMessage({
      version: '1.0',
      createSurface: { surfaceId: 's-nocat', dataModel: callerData },
    }).ok,
  );
  callerData.nested.count = 999;
  assertEquals(store.evaluateDynamicValue('s-nocat', { '@path': '/nested/count' }), 1);

  // Surface accepts component with explicit @catalogId override
  const rExplicit = store.processMessage({
    version: '1.0',
    updateComponents: {
      surfaceId: 's-nocat',
      components: [{
        id: 'root',
        component: 'Text',
        '@catalogId': A2UI_BASIC_CATALOG_ID,
        text: 'OK',
      }],
    },
  });
  assert(rExplicit.ok);

  // callRendererFunction enforces catalog, own-property function, and allowedCallers:'agent' (B7)
  const badCatCall = store.processMessage({
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'rc-1',
      callFunction: { '@call': 'formatNumber', catalogId: 'https://unknown.example/cat.json' },
    },
  });
  assertEquals(badCatCall.ok, false);
  assertEquals(badCatCall.errors[0]?.error.code, 'UNKNOWN_CATALOG');

  const protoFnCall = store.processMessage({
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'rc-2',
      callFunction: { '@call': 'constructor', catalogId: A2UI_BASIC_CATALOG_ID },
    },
  });
  assertEquals(protoFnCall.ok, false);
  assertEquals(protoFnCall.errors[0]?.error.code, 'UNKNOWN_FUNCTION');

  const openUrlByAgent = store.processMessage({
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'rc-3',
      callFunction: {
        '@call': 'openUrl',
        catalogId: A2UI_BASIC_CATALOG_ID,
        args: { url: 'https://docs.acme.example' },
      },
    },
  });
  assertEquals(openUrlByAgent.ok, false);
  assertEquals(openUrlByAgent.errors[0]?.error.code, 'CALLER_NOT_ALLOWED');

  const execResp = store.executeRendererFunctionCall({
    functionCallId: 'rc-4',
    callFunction: {
      '@call': 'formatNumber',
      catalogId: A2UI_BASIC_CATALOG_ID,
      args: { value: 12.5, decimals: 1 },
    },
  });
  assertEquals(execResp.rendererFunctionResponse, { functionCallId: 'rc-4', value: '12.5' });

  // Nested template scope + @index + explicit catalogId function call
  store.processMessage({
    version: '1.0',
    updateDataModel: {
      surfaceId: 's-nocat',
      path: '/items',
      value: [{ count: 3 }, { count: 7 }],
    },
  });
  const scopes = [{ basePath: '/items/1', index: 1 }];
  assertEquals(
    store.evaluateDynamicValue('s-nocat', { '@call': '@index', args: { offset: 1 } }, scopes),
    2,
  );
  assertEquals(
    store.evaluateDynamicValue(
      's-nocat',
      { '@call': 'double', catalogId: CUSTOM_CATALOG_ID, args: { n: { '@path': 'count' } } },
      scopes,
    ),
    14,
  );

  // Unredacted secret blocked on updateDataModel
  const secretAttempt = store.processMessage({
    version: '1.0',
    updateDataModel: {
      surfaceId: 's-nocat',
      path: '/cfg',
      value: { apiKey: 'sk-supersecret1234567890' },
    },
  });
  assertEquals(secretAttempt.ok, false);

  // Duplicate surface rejected until deleted
  assertEquals(
    store.processMessage({ version: '1.0', createSurface: { surfaceId: 's-nocat' } }).ok,
    false,
  );
  assert(store.processMessage({ version: '1.0', deleteSurface: { surfaceId: 's-nocat' } }).ok);
  assertEquals(store.getSurface('s-nocat'), undefined);
  assert(store.processMessage({ version: '1.0', createSurface: { surfaceId: 's-nocat' } }).ok);

  unsubscribe();
  assert(notifications.includes('s-nocat:deleted'));

  // Destructured processMessages works without `this` binding
  const { processMessages } = store;
  const destructuredRes = processMessages([
    { version: '1.0', createSurface: { surfaceId: 's-destructured' } },
  ]);
  assertEquals(destructuredRes.ok, true);
  assert(store.getSurface('s-destructured') !== undefined);

  // Nested __proto__ in executeRendererFunctionCall args is rejected before it runs
  const protoEvalRes = store.executeRendererFunctionCall({
    surfaceId: 's-nocat',
    functionCallId: 'fc-nested-proto',
    callFunction: {
      '@call': 'double',
      catalogId: CUSTOM_CATALOG_ID,
      args: { nested: JSON.parse('{"__proto__":{"polluted":true}}') },
    },
  });
  assertEquals(protoEvalRes.rendererFunctionResponse.error?.code, 'INVALID_FUNCTION_CALL');
});
