import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  A2UI_BASIC_CATALOG_ID,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import { compileExpress } from '../src/a2ui/express/mod.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  a2uiDynamicString,
  A2uiMacroAuthzError,
  A2uiMacroDomainError,
  A2uiMacroStructuralError,
  A2uiMacroValidationError,
  A2uiRecursionError,
  basicComponents,
  createA2uiMacroExpander,
  createComponentBuilder,
  dataPath,
  defineA2uiMacro,
  eventAction,
  filterDataModelForBoundary,
  macroParamsObject,
} from '../src/a2ui/macros/mod.ts';
import { chatChunkZodSchema } from '../../plugin-ai-core/src/contracts/v1/ai.contract-schemas.ts';

const stringSchema: StandardSchemaV1<unknown, string> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (v) =>
      typeof v === 'string' && v.length > 0
        ? { value: v }
        : { issues: [{ message: 'Expected non-empty string' }] },
  },
};

Deno.test('A2uiMacroExpander validates StandardSchemaV1 params, blocks dynamic bindings on plain scalars, and expands Express sidecar', async () => {
  const IncidentCard = defineA2uiMacro({
    name: 'IncidentCard',
    description: 'Authorized incident summary card',
    params: macroParamsObject({
      incidentId: stringSchema,
      subtitle: a2uiDynamicString(),
    }),
    authorize: (_args, ctx) => ctx.principal.roles?.includes('oncall') ?? false,
    expand: async ({ incidentId, subtitle }, ctx) => {
      await Promise.resolve();
      ctx.setData(`/incidents/${incidentId}/title`, `Incident ${incidentId}`); // default host-only
      ctx.setData(`/incidents/${incidentId}/severity`, 'SEV-1', { visibility: 'model-visible' });
      ctx.setData(`/incidents/${incidentId}/guestSummary`, 'Active alert', {
        visibility: 'guest-readable',
      });
      return basicComponents.card({
        child: basicComponents.column({
          children: [
            basicComponents.text({ text: dataPath(`/incidents/${incidentId}/title`) }),
            basicComponents.text({ text: subtitle, variant: 'caption' }),
          ],
        }),
      });
    },
  });

  const expander = createA2uiMacroExpander({
    macros: [IncidentCard],
    passthroughComponents: ['Column', 'Text'],
  });

  const inferenceCatalogs = expander.transformCatalogs([BASIC_CATALOG_DEFINITION]);
  assertEquals(inferenceCatalogs.length, 2);
  assertEquals(inferenceCatalogs[1]!.catalogId, A2UI_MACRO_SIDECAR_CATALOG_ID);
  assertEquals(Object.keys(inferenceCatalogs[0]!.components ?? {}).sort(), ['Column', 'Text']);

  const compiled = compileExpress(
    `
      surface("ops-1", sendDataModel=true)
      root = IncidentCard("inc-401", $/sub)
      $/sub = "Live feed"
    `,
    inferenceCatalogs,
  );

  // Authorized principal expands cleanly; sidecar stripped; sendDataModel locked false
  const result = await expander.expandMessages(compiled, {
    principal: { id: 'user-1', roles: ['oncall'] },
    tenant: { id: 'tenant-a' },
  });
  assertEquals(result.messages.length, 1);
  const create = result.messages[0]!;
  assertEquals('createSurface' in create, true);
  if ('createSurface' in create) {
    assertEquals(create.createSurface.catalogId, A2UI_BASIC_CATALOG_ID);
    assertEquals(create.createSurface.sendDataModel, false);
    assertEquals(
      (create.createSurface.components ?? []).some(
        (c) => c['@catalogId'] === A2UI_MACRO_SIDECAR_CATALOG_ID || c.component === 'IncidentCard',
      ),
      false,
    );
    // Expanded output materializes cleanly into the base catalog surface store
    const store = createA2uiSurfaceStore();
    assertEquals(store.processMessage(create).ok, true);

    // Outbound visibility filtering enforces strict host-only isolation
    const manifest = result.visibilityManifests['ops-1']!;
    assertEquals(manifest.sendDataModelLocked, true);
    assertEquals(filterDataModelForBoundary(create.createSurface.dataModel, manifest, 'model'), {
      incidents: { 'inc-401': { severity: 'SEV-1' } },
    });
    assertEquals(filterDataModelForBoundary(create.createSurface.dataModel, manifest, 'guest'), {
      incidents: { 'inc-401': { guestSummary: 'Active alert' } },
    });
  }

  // Plain scalar param rejects @path binding BEFORE expand() runs
  const dynamicOnScalar = compileExpress(
    `surface("ops-2")\nroot = IncidentCard(incidentId=$/untrusted, subtitle="ok")`,
    [BASIC_CATALOG_DEFINITION, {
      catalogId: A2UI_MACRO_SIDECAR_CATALOG_ID,
      components: { IncidentCard: { name: 'IncidentCard' } },
    }],
  );
  await assertRejects(
    () =>
      expander.expandMessages(dynamicOnScalar, {
        principal: { id: 'user-1', roles: ['oncall'] },
      }),
    A2uiMacroValidationError,
    'plain scalar',
  );
});

Deno.test('A2uiMacroExpander rolls back ctx.setData staging buffer on failure and blocks host-only action leaks', async () => {
  const CANARY = 'CANARY_PRIVATE_ACCOUNT_998877';

  const FailingMacro = defineA2uiMacro({
    name: 'FailingMacro',
    params: macroParamsObject({ entityId: stringSchema }),
    expand: ({ entityId }, ctx) => {
      ctx.setData(`/staged/${entityId}`, { sensitive: CANARY });
      throw new A2uiMacroDomainError(`Backend read failed for ${CANARY}`, 'BACKEND_UNAVAILABLE');
    },
  });

  const passthroughExpander = createA2uiMacroExpander({
    macros: [FailingMacro],
    onError: 'passthrough',
  });
  const compiled = compileExpress(
    'surface("s-fail")\nroot = FailingMacro("x1")',
    passthroughExpander.transformCatalogs(),
  );

  const res = await passthroughExpander.expandMessages(compiled, {
    principal: { id: 'u1' },
  });
  const create = res.messages[0]!;
  assertEquals('createSurface' in create, true);
  if ('createSurface' in create) {
    // Staging buffer discarded completely!
    assertEquals(create.createSurface.dataModel, undefined);
    // Passthrough emits schema-valid Basic Catalog inert Card (never raw CANARY or unexpanded macro)
    const serialized = JSON.stringify({ create, diagnostics: res.diagnostics });
    assertEquals(serialized.includes(CANARY), false);
    assertEquals(
      serialized.includes('FailingMacro') && serialized.includes('BACKEND_UNAVAILABLE'),
      true,
    );
    const store = createA2uiSurfaceStore();
    assertEquals(store.processMessage(create).ok, true);
  }

  // Host-only action.context leak is a structural security error and ALWAYS aborts (even with passthrough)
  const LeakyActionMacro = defineA2uiMacro({
    name: 'LeakyActionMacro',
    params: macroParamsObject({ recordId: stringSchema }),
    expand: ({ recordId }, ctx) => {
      ctx.setData(`/private/${recordId}/ssn`, '123-45-6789'); // host-only default
      return basicComponents.button({
        child: basicComponents.text({ text: 'Submit' }),
        action: eventAction('submit', { leaked: dataPath(`/private/${recordId}/ssn`) }),
      });
    },
  });
  const leakyExpander = createA2uiMacroExpander({
    macros: [LeakyActionMacro],
    onError: 'passthrough',
  });
  const leakyMsgs = compileExpress(
    'surface("s-leak")\nroot = LeakyActionMacro("p1")',
    leakyExpander.transformCatalogs(),
  );
  await assertRejects(
    () => leakyExpander.expandMessages(leakyMsgs, { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
    'host-only',
  );
});

Deno.test('A2uiMacroExpander ALWAYS aborts on structural/security errors (authz, truncation, secret guard, recursion) even under passthrough', async () => {
  // Reserved A2UI wire keys (`id`, `component`) are rejected at define time
  assertThrows(
    () =>
      defineA2uiMacro({
        name: 'BadParamMacro',
        params: macroParamsObject({ id: stringSchema }),
        expand: () => basicComponents.text({ text: 'never' }),
      }),
    A2uiMacroStructuralError,
    'reserved A2UI wire parameter',
  );

  const SecretMacro = defineA2uiMacro({
    name: 'SecretMacro',
    params: macroParamsObject({ entityId: stringSchema }),
    expand: (_args, ctx) => {
      ctx.setData('/creds', { apiKey: 'sk-live-secret-token-1234567890' });
      return basicComponents.text({ text: 'ok' });
    },
  });

  const GuardedMacro = defineA2uiMacro({
    name: 'GuardedMacro',
    params: macroParamsObject({ entityId: stringSchema }),
    authorize: () => false,
    expand: () => basicComponents.text({ text: 'never' }),
  });

  const RecursiveMacro = defineA2uiMacro({
    name: 'RecursiveMacro',
    params: macroParamsObject({ entityId: stringSchema }),
    expand: ({ entityId }) =>
      createComponentBuilder(A2UI_MACRO_SIDECAR_CATALOG_ID, 'RecursiveMacro')({ entityId }),
  });

  const expander = createA2uiMacroExpander({
    macros: [SecretMacro, GuardedMacro, RecursiveMacro],
    maxMacroDepth: 4,
    onError: 'passthrough',
  });
  const catalogs = expander.transformCatalogs();

  // 1. Truncated input (isFinal: false) ALWAYS aborts
  const okMsg = compileExpress('surface("t1")\nroot = Text("ok")', catalogs);
  await assertRejects(
    () => expander.expandMessages(okMsg, { principal: { id: 'u1' }, isFinal: false }),
    A2uiMacroStructuralError,
    'truncated',
  );

  // 2. Authorization failure ALWAYS aborts
  const authzMsg = compileExpress('surface("a1")\nroot = GuardedMacro("1")', catalogs);
  await assertRejects(
    () => expander.expandMessages(authzMsg, { principal: { id: 'u1' } }),
    A2uiMacroAuthzError,
  );

  // 3. Secret guard failure ALWAYS aborts
  const secretMsg = compileExpress('surface("sec1")\nroot = SecretMacro("1")', catalogs);
  await assertRejects(
    () => expander.expandMessages(secretMsg, { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
    'Unredacted secret',
  );

  // 4. Recursion overflow ALWAYS aborts
  const recMsg = compileExpress('surface("r1")\nroot = RecursiveMacro("1")', catalogs);
  await assertRejects(
    () => expander.expandMessages(recMsg, { principal: { id: 'u1' } }),
    A2uiRecursionError,
  );
});

Deno.test('Canonical AgentChunk discriminants align with plugin-ai-core chatChunkZodSchema', () => {
  const validA2ui = chatChunkZodSchema.safeParse({
    type: 'a2ui-message',
    surfaceId: 's1',
    isFinal: true,
    message: {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'Hi' }],
      },
    },
  });
  assertEquals(validA2ui.success, true);

  const invalidA2ui = chatChunkZodSchema.safeParse({
    type: 'a2ui-message',
    isFinal: true,
    message: { version: '0.9', createSurface: { surfaceId: 's1' } },
  });
  assertEquals(invalidA2ui.success, false);

  const validStatus = chatChunkZodSchema.safeParse({
    type: 'a2ui-stream-status',
    surfaceId: 's1',
    status: 'truncated',
    isFinal: false,
    error: { code: 'A2UI_STREAM_TRUNCATED', message: 'Unclosed block', line: 4, column: 1 },
  });
  assertEquals(validStatus.success, true);

  const validMcp = chatChunkZodSchema.safeParse({
    type: 'mcp-app-resource',
    uri: 'ui://acme.example/chart',
    mimeType: 'text/html;profile=mcp-app',
    serverName: 'analytics',
    toolCallId: 'tc-1',
    meta: { ui: { prefersBorder: true } },
  });
  assertEquals(validMcp.success, true);
});

Deno.test('Macros carry weight/accessibility onto expanded root, inspect Valibot .entries, and preserve set/delete/set order', async () => {
  // Valibot-style schema with `.entries` catches reserved params at define time
  const valibotLike = {
    entries: { id: stringSchema },
    '~standard': {
      version: 1 as const,
      vendor: 'valibot',
      validate: (v: unknown) => ({ value: v as Record<string, unknown> }),
    },
  };
  assertThrows(
    () =>
      defineA2uiMacro({
        name: 'ValibotReserved',
        params: valibotLike,
        expand: () => basicComponents.text({ text: 'never' }),
      }),
    A2uiMacroStructuralError,
    'reserved A2UI wire parameter',
  );

  // weight and accessibility carry onto expanded root (and weight onto passthrough card)
  const BalanceCard = defineA2uiMacro({
    name: 'BalanceCard',
    params: macroParamsObject({ tag: stringSchema }),
    expand: ({ tag }, ctx) => {
      ctx.setData('/balance', '$42,000');
      return basicComponents.card({
        child: basicComponents.text({ text: dataPath('/balance') }),
        ...(tag === 'explicit-weight' ? { weight: 5 } : {}),
      });
    },
  });
  const FailingMacro = defineA2uiMacro({
    name: 'FailingMacro',
    params: macroParamsObject({ tag: stringSchema }),
    expand: () => {
      throw new A2uiMacroDomainError('hidden details', 'TEMP_DOWN');
    },
  });
  const OrderedWritesMacro = defineA2uiMacro({
    name: 'OrderedWrites',
    params: macroParamsObject({ tag: stringSchema }),
    expand: ({ tag }, ctx) => {
      ctx.setData('/a', 1, { visibility: 'model-visible' });
      ctx.setData('/a', null, { visibility: 'model-visible' });
      ctx.setData('/a', 2, { visibility: 'model-visible' });
      return basicComponents.text({ text: tag });
    },
  });

  const exp = createA2uiMacroExpander({
    macros: [BalanceCard, FailingMacro, OrderedWritesMacro],
    onError: 'passthrough',
  });
  const res = await exp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'carry-1',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Row', children: ['c1', 'c2', 'c3', 'c4'] },
        {
          id: 'c1',
          component: 'BalanceCard',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: 'inherit-weight',
          weight: 2,
          accessibility: { label: 'Account summary' },
        },
        {
          id: 'c2',
          component: 'BalanceCard',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: 'explicit-weight',
          weight: 9,
        },
        {
          id: 'c3',
          component: 'FailingMacro',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: 'fail',
          weight: 3,
        },
        {
          id: 'c4',
          component: 'OrderedWrites',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: 'ord',
        },
      ],
    },
  }], { principal: { id: 'u1' } });

  assertEquals(res.messages.length, 1);
  const cs = res.messages[0]!;
  assertEquals('createSurface' in cs, true);
  if ('createSurface' in cs) {
    const byId = new Map((cs.createSurface.components ?? []).map((c) => [c.id, c]));
    assertEquals(byId.get('c1')?.weight, 2);
    assertEquals(byId.get('c1')?.accessibility, { label: 'Account summary' });
    assertEquals(byId.get('c2')?.weight, 5);
    assertEquals(byId.get('c3')?.component, 'Card');
    assertEquals(byId.get('c3')?.weight, 3);
    assertEquals(cs.createSurface.dataModel?.a, 2);

    const store = createA2uiSurfaceStore();
    assertEquals(store.processMessage(cs).ok, true);
  }
});
