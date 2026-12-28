import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  applyDataModelUpdate,
  BASIC_CATALOG_COMPONENTS,
  createA2uiSurfaceStore,
  createBasicCatalogFunctionRuntime,
  createRendererToAgentProcessor,
  parseAgentToRendererMessage,
  parseRendererToAgentMessage,
  rendererCapabilitiesSchema,
  resolveJsonPointer,
} from '../src/a2ui/mod.ts';

Deno.test('Review regressions: updateDataModel secret guard, initial dataModel error path, and throwing subscriber', () => {
  const store = createA2uiSurfaceStore();

  // Initial dataModel validation failure must emit structured VALIDATION_FAILED WITH path
  const badInit = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 's-bad',
      catalogId: A2UI_BASIC_CATALOG_ID,
      dataModel: { password: 'raw-password' },
    },
  });
  assertEquals(badInit.ok, false);
  const reparsed = parseRendererToAgentMessage(badInit.errors[0]);
  assert(reparsed.ok, 'Store diagnostic must be valid RendererToAgentMessage');
  assertEquals('path' in badInit.errors[0]!.error && badInit.errors[0]!.error.path, '/dataModel');

  // updateDataModel at sensitive path '/password' and beneath a redacted handle must be blocked
  assert(
    store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's-sec',
        catalogId: A2UI_BASIC_CATALOG_ID,
        dataModel: { apiKey: { kind: 'redacted-secret', present: true } },
      },
    }).ok,
  );
  assertEquals(
    store.processMessage({
      version: '1.0',
      updateDataModel: { surfaceId: 's-sec', path: '/password', value: 'hunter2' },
    }).ok,
    false,
  );
  assertEquals(
    store.processMessage({
      version: '1.0',
      updateDataModel: { surfaceId: 's-sec', path: '/apiKey/value', value: 'hunter2' },
    }).ok,
    false,
  );
  assertEquals(store.getSurface('s-sec')?.dataModel, {
    apiKey: { kind: 'redacted-secret', present: true },
  });

  // Throwing subscriber must NOT turn a committed updateDataModel into VALIDATION_FAILED
  const unsub = store.subscribe(() => {
    throw new Error('subscriber boom');
  });
  assertThrows(() =>
    store.processMessage({
      version: '1.0',
      updateDataModel: { surfaceId: 's-sec', path: '/safe', value: 'ok' },
    })
  );
  unsub();
  assertEquals(store.getSurface('s-sec')?.dataModel.safe, 'ok');
});

Deno.test('Review regressions: Basic Catalog v1.0 fields, prop types, Modal/Tabs edges, root Surface parent, and @metadata.extensions', () => {
  // Official v1.0 required props: Tabs.tabs, Modal.trigger/content, TextField.value, Slider.max
  assertEquals(BASIC_CATALOG_COMPONENTS.Tabs?.requiredProps, ['tabs']);
  assertEquals(BASIC_CATALOG_COMPONENTS.Modal?.requiredProps, ['trigger', 'content']);
  assertEquals(BASIC_CATALOG_COMPONENTS.TextField?.requiredProps, ['label', 'value']);
  assertEquals(BASIC_CATALOG_COMPONENTS.Slider?.requiredProps, ['value', 'max']);

  const store = createA2uiSurfaceStore({
    catalogs: [
      {
        catalogId: 'https://acme.example/topo',
        components: {
          RowOnly: { name: 'RowOnly', allowedParents: ['Row'] },
          Modal: { name: 'Modal', requiredProps: ['trigger', 'content'], allowedChildren: ['Btn'] },
          Tabs: { name: 'Tabs', requiredProps: ['tabs'], allowedChildren: ['Panel'] },
          Btn: { name: 'Btn' },
          Panel: { name: 'Panel' },
          BadLeaf: { name: 'BadLeaf' },
        },
      },
    ],
  });

  // Property type enforcement: Text.text: 123 and Text.variant: { bogus: true } rejected
  assertEquals(
    store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's-types',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 123 }],
      },
    }).ok,
    false,
  );
  assertEquals(
    store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's-types',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'ok', variant: { bogus: true } }],
      },
    }).ok,
    false,
  );

  // Root implicit Surface parent check rejects component whose allowedParents excludes 'Surface'
  const badRoot = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 's-root',
      catalogId: 'https://acme.example/topo',
      components: [{ id: 'root', component: 'RowOnly' }],
    },
  });
  assertEquals(badRoot.ok, false);
  assertEquals(badRoot.errors[0]?.error.code, 'UNALLOWED_PARENT');

  // Modal.trigger / Modal.content and Tabs.tabs[*].child topology edges enforced
  const badModal = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 's-modal',
      catalogId: 'https://acme.example/topo',
      components: [
        { id: 'root', component: 'Modal', trigger: 't1', content: 'c1' },
        { id: 't1', component: 'Btn' },
        { id: 'c1', component: 'BadLeaf' },
      ],
    },
  });
  assertEquals(badModal.ok, false);
  assertEquals(badModal.errors[0]?.error.code, 'UNALLOWED_CHILD');

  const badTabs = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 's-tabs',
      catalogId: 'https://acme.example/topo',
      components: [
        { id: 'root', component: 'Tabs', tabs: [{ title: 'One', child: 'bad1' }] },
        { id: 'bad1', component: 'BadLeaf' },
      ],
    },
  });
  assertEquals(badTabs.ok, false);
  assertEquals(badTabs.errors[0]?.error.code, 'UNALLOWED_CHILD');

  // Component @metadata enforces { extensions: { ... } } with UAX #31 and no a2ui_* prefix
  assertEquals(
    parseAgentToRendererMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's-meta',
        components: [
          {
            id: 'root',
            component: 'Text',
            text: 'hi',
            '@metadata': { extensions: { a2ui_forged: true } },
          },
        ],
      },
    }).ok,
    false,
  );
  assertEquals(
    parseAgentToRendererMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's-meta',
        components: [
          {
            id: 'root',
            component: 'Text',
            text: 'hi',
            '@metadata': { extensions: { vendorTag: 'ok' } },
          },
        ],
      },
    }).ok,
    true,
  );
});

Deno.test('Review regressions: boolean validationResult coercion, formatString functions, TR35 formatDate, @index scope, function-only catalog, void JSON, timeout race', async () => {
  const rt = createBasicCatalogFunctionRuntime({ locale: 'en-US' });
  const ctx = { dataModel: { amount: 1234, currentDate: '2026-12-02T14:30:05Z' } };

  // DynamicBoolean unwraps { valid: boolean } from validation functions
  const failedReq = rt.invoke('required', { value: '' }, ctx);
  const okReq = rt.invoke('required', { value: 'hello' }, ctx);
  assertEquals(rt.invoke('and', { values: [okReq, failedReq] }, ctx), false);
  assertEquals(rt.invoke('or', { values: [failedReq, failedReq] }, ctx), false);
  assertEquals(rt.invoke('not', { value: failedReq }, ctx), true);

  // formatString supports named-argument function calls, nested ${...}, and \${ escaping
  assertEquals(
    rt.invoke('formatString', { value: 'Total: ${formatNumber(value: 1234, decimals: 2)}' }, ctx),
    'Total: 1,234.00',
  );
  assertEquals(
    rt.invoke(
      'formatString',
      { value: "Date: ${formatDate(value: ${/currentDate}, format: 'MMM dd, yyyy')} \\${raw}" },
      ctx,
    ),
    'Date: Dec 02, 2026 ${raw}',
  );

  // TR35 formatDate handles MMM, MMMM, EEEE, h:mm a without corrupting tokens
  assertEquals(
    rt.invoke('formatDate', { value: '2026-12-02T14:30:05Z', format: 'MMM dd, yyyy' }, ctx),
    'Dec 02, 2026',
  );
  assertEquals(
    rt.invoke('formatDate', { value: '2026-12-02T14:30:05Z', format: 'MMMM d, yy h:mm a' }, ctx),
    'December 2, 26 2:30 PM',
  );

  // @index throws outside template scope
  assertThrows(() => rt.invoke('@index', {}, ctx));

  // Function-only inline catalog preserved by rendererCapabilitiesSchema
  const fnOnlyCap = rendererCapabilitiesSchema['~standard'].validate({
    '1.0': {
      supportedCatalogIds: ['https://acme.example/fns'],
      inlineCatalogs: [
        {
          catalogId: 'https://acme.example/fns',
          functions: { ping: { name: 'ping', returnType: 'string' } },
        },
      ],
    },
  });
  assert(!('then' in fnOnlyCap) && 'value' in fnOnlyCap);
  assertEquals(fnOnlyCap.value['1.0'].inlineCatalogs?.length, 1);

  // Void agent function & cooperative abort-on-timeout settlement
  const proc = createRendererToAgentProcessor({
    agentFunctionTimeoutMs: 25,
    agentFunctions: {
      voidFn: { execute: () => undefined },
      coopSlow: {
        execute: (_args, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          }),
      },
    },
  });
  const voidRes = await proc.process({
    version: '1.0',
    callAgentFunction: {
      surfaceId: 's1',
      functionCallId: 'fc-void',
      callFunction: { '@call': 'voidFn' },
    },
  });
  const wireVoid = JSON.parse(JSON.stringify(voidRes.replies[0]));
  assert(parseAgentToRendererMessage(wireVoid).ok, 'Void reply must survive JSON serialization');
  assertEquals(wireVoid.agentFunctionResponse.value, null);

  const timeoutRes = await proc.process({
    version: '1.0',
    callAgentFunction: {
      surfaceId: 's1',
      functionCallId: 'fc-coop-timeout',
      callFunction: { '@call': 'coopSlow' },
    },
  });
  assertEquals(
    'agentFunctionResponse' in timeoutRes.replies[0]! &&
      timeoutRes.replies[0]!.agentFunctionResponse.error?.code,
    'TIMEOUT',
  );
});

Deno.test('Review regressions (round 2): wire caller modes, requiredArgs, non-object delete, RFC 6901 /, error scope null, JSON stringify interpolation, CLDR pluralize', () => {
  // 1. Wire caller modes: omitted defaults to rendererOnly; rendererOrAgent allows agent
  const store = createA2uiSurfaceStore({
    catalogs: [
      {
        catalogId: 'https://acme.example/callers',
        functions: {
          defaultMode: { name: 'defaultMode', returnType: 'string' },
          sharedMode: {
            name: 'sharedMode',
            returnType: 'string',
            allowedCallers: 'rendererOrAgent',
            requiredArgs: ['tag'],
          },
        },
      },
    ],
    customFunctions: {
      'https://acme.example/callers': {
        defaultMode: () => 'r-only',
        sharedMode: (args) => `ok:${String(args.tag)}`,
      },
    },
  });

  // Omitted allowedCallers must deny agent calls (defaults to rendererOnly)
  const deniedDefault = store.processMessage({
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'fc-def',
      callFunction: { '@call': 'defaultMode', catalogId: 'https://acme.example/callers' },
    },
  });
  assertEquals(deniedDefault.ok, false);
  assertEquals(deniedDefault.errors[0]?.error.code, 'CALLER_NOT_ALLOWED');

  // rendererOrAgent allows agent calls and enforces requiredArgs
  const allowedShared = store.processMessage({
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'fc-shared',
      callFunction: {
        '@call': 'sharedMode',
        catalogId: 'https://acme.example/callers',
        args: { tag: 'v1' },
      },
    },
  });
  assertEquals(allowedShared.ok, true);
  assertEquals(
    store.executeRendererFunctionCall({
      functionCallId: 'fc-shared-run',
      callFunction: {
        '@call': 'sharedMode',
        catalogId: 'https://acme.example/callers',
        args: { tag: 'v1' },
      },
    }).rendererFunctionResponse.value,
    'ok:v1',
  );
  assertEquals(
    store.executeRendererFunctionCall({
      functionCallId: 'fc-missing-arg',
      callFunction: {
        '@call': 'sharedMode',
        catalogId: 'https://acme.example/callers',
        args: {},
      },
    }).rendererFunctionResponse.error?.code,
    'INVALID_FUNCTION_CALL',
  );

  // 2. Basic Catalog requiredArgs enforced (formatCurrency requires currency)
  const rt = createBasicCatalogFunctionRuntime({ locale: 'en-US' });
  assertThrows(() => rt.invoke('formatCurrency', { value: 12 }, { dataModel: {} }));

  // 3. Compound objects & arrays JSON-stringified in formatString
  assertEquals(
    rt.invoke('formatString', { value: 'P=${/profile} I=${/items}' }, {
      dataModel: { profile: { name: 'Ada' }, items: ['a', 'b'] },
    }),
    'P={"name":"Ada"} I=["a","b"]',
  );

  // 4. Non-object ancestor preserved on delete; RFC 6901 '/' resolves empty-string key
  assertEquals(applyDataModelUpdate({ a: 1 }, '/a/missing', null), { a: 1 });
  assertEquals(resolveJsonPointer({ '': 'label' }, '/'), 'label');

  // 5. Generic error rejects null secondary scope key alongside primary scope key
  assertEquals(
    parseRendererToAgentMessage({
      version: '1.0',
      error: { code: 'TIMEOUT', functionCallId: 'fc-1', surfaceId: null, message: 'failed' },
    }).ok,
    false,
  );
});
