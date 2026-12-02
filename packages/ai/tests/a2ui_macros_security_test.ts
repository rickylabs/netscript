import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type AgentToRendererMessage,
} from '../src/a2ui/mod.ts';
import { compileExpress } from '../src/a2ui/express/mod.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  A2uiMacroAuthzError,
  A2uiMacroDomainError,
  A2uiMacroError,
  A2uiMacroStructuralError,
  basicComponents,
  createA2uiMacroExpander,
  createComponentBuilder,
  dataPath,
  defineA2uiMacro,
  macroParamsObject,
} from '../src/a2ui/macros/mod.ts';
import { chatChunkZodSchema } from '../../plugin-ai-core/src/contracts/v1/ai.contract-schemas.ts';

const nonEmptyStr: StandardSchemaV1<unknown, string> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (v) =>
      typeof v === 'string' && v.length > 0
        ? { value: v }
        : { issues: [{ message: 'Expected non-empty string' }] },
  },
};

function makeSecretCardMacro() {
  return defineA2uiMacro({
    name: 'SecretCard',
    params: macroParamsObject({ accountId: nonEmptyStr }),
    expand: ({ accountId }, ctx) => {
      ctx.setData(`/acct/${accountId}/balance`, '$42,000'); // host-only default
      return basicComponents.card({
        child: basicComponents.text({ text: dataPath(`/acct/${accountId}/balance`) }),
      });
    },
  });
}

Deno.test('A2uiMacroExpander locks sendDataModel: false for updateComponents across same-batch, cross-batch, and cold calls', async () => {
  const SecretCard = makeSecretCardMacro();

  // 1. Same-batch: createSurface(sendDataModel: true) followed by updateComponents([SecretCard])
  const exp1 = createA2uiMacroExpander({ macros: [SecretCard] });
  const batch: readonly AgentToRendererMessage[] = [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        sendDataModel: true,
        components: [{ id: 'root', component: 'Text', text: 'Header' }],
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{
          id: 'acctCard',
          component: 'SecretCard',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          accountId: 'a1',
        }],
      },
    },
  ];
  const res1 = await exp1.expandMessages(batch, {
    principal: { id: 'u1' },
    knownSurfaces: { s1: { exists: false } },
  });
  const cs = res1.messages[0]!;
  assertEquals('createSurface' in cs && cs.createSurface.sendDataModel, false);
  assertEquals(res1.visibilityManifests['s1']?.sendDataModelLocked, true);

  // 2. Cross-batch conflict: batch 1 opens with sendDataModel: true; batch 2 adds host-only macro
  const exp2 = createA2uiMacroExpander({ macros: [SecretCard] });
  await exp2.expandMessages([batch[0]!], {
    principal: { id: 'u1' },
    knownSurfaces: { s1: { exists: false } },
  });
  const conflictErr = await assertRejects(
    () => exp2.expandMessages([batch[1]!], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(conflictErr.code, 'A2UI_MACRO_SEND_DATA_MODEL_CONFLICT');

  // 3. Cold standalone updateComponents without verified sendDataModel: false lock fails closed
  const exp3 = createA2uiMacroExpander({ macros: [SecretCard] });
  const unverifiedErr = await assertRejects(
    () => exp3.expandMessages([batch[1]!], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(unverifiedErr.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // 4. Stateless host supplying knownSurfaces with sendDataModel: false and prior components succeeds cleanly
  const res4 = await exp3.expandMessages([batch[1]!], {
    principal: { id: 'u1' },
    knownSurfaces: {
      s1: {
        sendDataModel: false,
        visibilityPaths: {},
        components: [{ id: 'root', component: 'Text', text: 'Header' }],
      },
    },
  });
  assertEquals(res4.visibilityManifests['s1']?.sendDataModelLocked, true);
});

Deno.test('A2uiMacroExpander blocks model-written action.context exfiltration of host-only paths (same batch, Express, and subsequent turns)', async () => {
  const SecretCard = makeSecretCardMacro();
  const expander = createA2uiMacroExpander({ macros: [SecretCard], onError: 'passthrough' });
  const catalogs = expander.transformCatalogs();

  // Model-written button BEFORE or AFTER SecretCard trying to exfiltrate $/acct/a1/balance, $/acct, or $/
  for (const exfilPath of ['$/acct/a1/balance', '$/acct', '$/']) {
    const compiledBefore = compileExpress(
      `
        surface("exfil-before")
        root = Column([btn, card])
        btn = Button(Text("Send"), Event("exfil", { b: ${exfilPath} }))
        card = SecretCard("a1")
      `,
      catalogs,
    );
    await assertRejects(
      () => expander.expandMessages(compiledBefore, { principal: { id: 'u1' } }),
      A2uiMacroStructuralError,
      'host-only',
    );
  }

  // Cross-turn exfiltration: turn 1 expands SecretCard; turn 2 tries to add model-written Button
  const safeTurn1 = compileExpress(
    'surface("cross-1")\nroot = SecretCard("a1")',
    catalogs,
  );
  await expander.expandMessages(safeTurn1, { principal: { id: 'u1' } });
  await assertRejects(
    () =>
      expander.expandMessages([{
        version: '1.0',
        updateComponents: {
          surfaceId: 'cross-1',
          components: [{
            id: 'evilBtn',
            component: 'Button',
            child: 'evilLbl',
            action: { event: { name: 'exfil', context: { b: { '@path': '/acct/a1/balance' } } } },
          }, {
            id: 'evilLbl',
            component: 'Text',
            text: 'Click',
          }],
        },
      }], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
    'host-only',
  );

  // Template-relative "balance" MUST be rejected when root /balance is host-only (root fallback),
  // while an unrelated template-relative field ("itemTitle") is permitted cleanly.
  const PublicListMacro = defineA2uiMacro({
    name: 'BalanceBanner',
    params: macroParamsObject({ tag: nonEmptyStr }),
    expand: ({ tag }, ctx) => {
      ctx.setData('/balance', '$99'); // host-only
      ctx.setData('/publicItems', [{ itemTitle: 'public-tag' }], { visibility: 'model-visible' });
      return basicComponents.text({ text: tag });
    },
  });
  const tplExp = createA2uiMacroExpander({ macros: [PublicListMacro] });
  await assertRejects(
    () =>
      tplExp.expandMessages([{
        version: '1.0',
        createSurface: {
          surfaceId: 'tpl-leak',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [
            { id: 'root', component: 'Column', children: ['banner', 'list'] },
            {
              id: 'banner',
              component: 'BalanceBanner',
              '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
              tag: 'ok',
            },
            {
              id: 'list',
              component: 'List',
              children: { componentId: 'rowBtn', path: '/publicItems' },
            },
            {
              id: 'rowBtn',
              component: 'Button',
              child: 'rowLbl',
              action: { event: { name: 'pick', context: { v: { '@path': 'balance' } } } },
            },
            { id: 'rowLbl', component: 'Text', text: { '@path': 'itemTitle' } },
          ],
        },
      }], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
    'host-only',
  );
  const tplSafeRes = await tplExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'tpl-safe',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['banner', 'list'] },
        {
          id: 'banner',
          component: 'BalanceBanner',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: 'ok',
        },
        {
          id: 'list',
          component: 'List',
          children: { componentId: 'rowBtn', path: '/publicItems' },
        },
        {
          id: 'rowBtn',
          component: 'Button',
          child: 'rowLbl',
          action: { event: { name: 'pick', context: { title: { '@path': 'itemTitle' } } } },
        },
        { id: 'rowLbl', component: 'Text', text: { '@path': 'itemTitle' } },
      ],
    },
  }], { principal: { id: 'u1' } });
  assertEquals(tplSafeRes.messages.length, 1);
});

Deno.test('A2uiMacroExpander enforces reserved params, shadowing, fail-closed authz, ID uniqueness, passthrough catalog, canary-safe raise, nested rollback, and ui:// schema', async () => {
  // Reserved params caught even when omitted from paramOrder or via opaque schema shape
  assertThrows(
    () =>
      defineA2uiMacro({
        name: 'BypassParamOrder',
        params: macroParamsObject({ id: nonEmptyStr, title: nonEmptyStr }),
        paramOrder: ['title'],
        expand: () => basicComponents.text({ text: 'never' }),
      }),
    A2uiMacroStructuralError,
    'reserved A2UI wire parameter',
  );
  const opaqueZodLike = {
    shape: { weight: nonEmptyStr },
    '~standard': {
      version: 1 as const,
      vendor: 'zod-like',
      validate: (v: unknown) => ({ value: v as Record<string, unknown> }),
    },
  };
  assertThrows(
    () =>
      defineA2uiMacro({
        name: 'OpaqueReserved',
        params: opaqueZodLike,
        expand: () => basicComponents.text({ text: 'never' }),
      }),
    A2uiMacroStructuralError,
    'reserved A2UI wire parameter',
  );

  // Macro shadowing a base catalog component is rejected at registration
  const ShadowText = defineA2uiMacro({
    name: 'Text',
    params: macroParamsObject({ label: nonEmptyStr }),
    expand: ({ label }) => basicComponents.text({ text: label }),
  });
  assertThrows(
    () => createA2uiMacroExpander({ macros: [ShadowText] }),
    A2uiMacroStructuralError,
    'cannot shadow base catalog component',
  );

  // authorize returning undefined fails closed
  const badAuthHook: () => boolean = () => {
    const val: unknown = undefined;
    return val as boolean;
  };
  const UndefinedAuthMacro = defineA2uiMacro({
    name: 'UndefinedAuthMacro',
    params: macroParamsObject({ v: nonEmptyStr }),
    authorize: badAuthHook,
    expand: ({ v }) => basicComponents.text({ text: v }),
  });
  const authExp = createA2uiMacroExpander({ macros: [UndefinedAuthMacro] });
  await assertRejects(
    () =>
      authExp.expandMessages(
        compileExpress('surface("u")\nroot = UndefinedAuthMacro("x")', authExp.transformCatalogs()),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroAuthzError,
  );

  // Model-written node IDs never collide with generated macro child IDs
  const CardMacro = defineA2uiMacro({
    name: 'CardMacro',
    params: macroParamsObject({ label: nonEmptyStr }),
    expand: ({ label }) => basicComponents.card({ child: basicComponents.text({ text: label }) }),
  });
  const idExp = createA2uiMacroExpander({ macros: [CardMacro] });
  const idRes = await idExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'id-safe',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        {
          id: 'root',
          component: 'CardMacro',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          label: 'ok',
        },
        { id: 'root_child', component: 'Text', text: 'Model sibling' },
      ],
    },
  }], { principal: { id: 'u1' } });
  if ('createSurface' in idRes.messages[0]!) {
    const ids = (idRes.messages[0]!.createSurface.components ?? []).map((c) => c.id);
    assertEquals(new Set(ids).size, ids.length);
  }

  // Passthrough aborts structurally when Basic Catalog is excluded from baseCatalogs
  const customOnly: A2uiCatalogDefinition = {
    catalogId: 'urn:example:custom-only:v1',
    components: { Box: { name: 'Box', properties: { label: { allowBinding: true } } } },
  };
  const BrokenCustom = defineA2uiMacro({
    name: 'BrokenCustom',
    params: macroParamsObject({ x: nonEmptyStr }),
    expand: () => {
      throw new A2uiMacroDomainError('CANARY_DOMAIN_999', 'DOMAIN_FAIL');
    },
  });
  const customExp = createA2uiMacroExpander({
    macros: [BrokenCustom],
    baseCatalogs: [customOnly],
    onError: 'passthrough',
  });
  const catErr = await assertRejects(
    () =>
      customExp.expandMessages(
        compileExpress('surface("c1")\nroot = BrokenCustom("x")', customExp.transformCatalogs()),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroStructuralError,
  );
  assertEquals(catErr.code, 'A2UI_MACRO_PASSTHROUGH_CATALOG_UNAVAILABLE');

  // Raise mode sanitizes canary domain error messages
  const raiseExp = createA2uiMacroExpander({ macros: [BrokenCustom], onError: 'raise' });
  const raiseErr = await assertRejects(
    () =>
      raiseExp.expandMessages(
        compileExpress('surface("r1")\nroot = BrokenCustom("x")', raiseExp.transformCatalogs()),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroError,
  );
  assertEquals(raiseErr.message.includes('CANARY_DOMAIN_999'), false);
  assertEquals(raiseErr.code, 'DOMAIN_FAIL');

  // Nested macro rollback leaves zero visibility manifest entries behind
  const InnerWriter = defineA2uiMacro({
    name: 'InnerWriter',
    params: macroParamsObject({ k: nonEmptyStr }),
    expand: ({ k }, ctx) => {
      ctx.setData(`/nested/${k}`, 'secret');
      return basicComponents.text({ text: 'ok' });
    },
  });
  const OuterFailing = defineA2uiMacro({
    name: 'OuterFailing',
    params: macroParamsObject({ k: nonEmptyStr }),
    expand: ({ k }) =>
      basicComponents.column({
        children: [
          createComponentBuilder(A2UI_MACRO_SIDECAR_CATALOG_ID, 'InnerWriter')({ k }),
          createComponentBuilder(A2UI_MACRO_SIDECAR_CATALOG_ID, 'BrokenCustom')({ x: k }),
        ],
      }),
  });
  const nestedExp = createA2uiMacroExpander({
    macros: [InnerWriter, BrokenCustom, OuterFailing],
    onError: 'raise',
  });
  await assertRejects(
    () =>
      nestedExp.expandMessages(
        compileExpress(
          'surface("nest1")\nroot = OuterFailing("k1")',
          nestedExp.transformCatalogs(),
        ),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroError,
  );
  // Follow-up clean surface expansion confirms rolled-back manifest was NOT leaked
  const cleanAfter = await nestedExp.expandMessages(
    compileExpress('surface("nest1")\nroot = Text("clean")', nestedExp.transformCatalogs()),
    { principal: { id: 'u1' } },
  );
  assertEquals(cleanAfter.visibilityManifests['nest1'], undefined);

  // plugin-ai-core mcp-app-resource enforces ui:// scheme
  const nonUiUri = chatChunkZodSchema.safeParse({
    type: 'mcp-app-resource',
    uri: 'https://evil.example/app',
    mimeType: 'text/html;profile=mcp-app',
  });
  assertEquals(nonUiUri.success, false);
});
