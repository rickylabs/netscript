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

  // 4. Topology violations emit structured UNALLOWED_CHILD / UNALLOWED_PARENT errors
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
      ],
    },
  });
  assertEquals(r4.ok, false);
  assert(r4.errors.some((e) => e.error.code === 'UNALLOWED_CHILD'));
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
  const rNoCat = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 's-nocat',
      components: [{ id: 'root', component: 'Text', text: 'Hello' }],
    },
  });
  assertEquals(rNoCat.ok, false);
  assertEquals(rNoCat.errors[0]?.error.code, 'UNKNOWN_CATALOG');

  // Same surface accepts component with explicit @catalogId override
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
});
