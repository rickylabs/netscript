import { assertEquals, assertRejects } from '@std/assert';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { A2UI_BASIC_CATALOG_ID, type AgentToRendererMessage } from '../src/a2ui/mod.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  A2uiMacroStructuralError,
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  macroParamsObject,
} from '../src/a2ui/macros/mod.ts';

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

function makeBalanceMacro() {
  return defineA2uiMacro({
    name: 'BalanceCard',
    params: macroParamsObject({ tag: nonEmptyStr }),
    expand: ({ tag }, ctx) => {
      ctx.setData('/balance', '$42,000'); // host-only default
      ctx.setData('/orderId', 'ORD-9', { visibility: 'model-visible' });
      return basicComponents.card({
        child: basicComponents.text({ text: dataPath('/balance') }),
        ...(tag === 'explicit-weight' ? { weight: 5 } : {}),
      });
    },
  });
}

Deno.test('A2uiMacroExpander blocks nested template leaks, formatString interpolation, openUrl, userMessage, and undeclared remote @call', async () => {
  const BalanceCard = makeBalanceMacro();
  const NestedSecretMacro = defineA2uiMacro({
    name: 'NestedSecret',
    params: macroParamsObject({ tag: nonEmptyStr }),
    expand: ({ tag }, ctx) => {
      ctx.setData('/groups/sub/secret', 'TOP-SECRET');
      return basicComponents.text({ text: tag });
    },
  });
  const expander = createA2uiMacroExpander({ macros: [BalanceCard, NestedSecretMacro] });

  const makeSurfaceWith = (
    extraComponents: readonly Record<string, unknown>[],
    macroNode: Record<string, unknown> = {
      id: 'card',
      component: 'BalanceCard',
      '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
      tag: 'ok',
    },
  ): readonly AgentToRendererMessage[] => [{
    version: '1.0',
    createSurface: {
      surfaceId: 's-leak',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['card', 'probe'] },
        macroNode as { readonly id: string; readonly component: string },
        ...(extraComponents as { readonly id: string; readonly component: string }[]),
      ],
    },
  }];

  // 1. formatString ${/balance} in event.context
  const err1 = await assertRejects(
    () =>
      expander.expandMessages(
        makeSurfaceWith([
          {
            id: 'probe',
            component: 'Button',
            child: 'lbl',
            action: {
              event: {
                name: 'exfil',
                context: {
                  v: { '@call': 'formatString', args: { value: '${/balance}' } },
                },
              },
            },
          },
          { id: 'lbl', component: 'Text', text: 'Go' },
        ]),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroStructuralError,
  );
  assertEquals(err1.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // 2. openUrl with formatString("https://x.example/?q=${/balance}")
  const err2 = await assertRejects(
    () =>
      expander.expandMessages(
        makeSurfaceWith([
          {
            id: 'probe',
            component: 'Button',
            child: 'lbl',
            action: {
              functionCall: {
                '@call': 'openUrl',
                args: {
                  url: {
                    '@call': 'formatString',
                    args: { value: 'https://x.example/?q=${/balance}' },
                  },
                },
              },
            },
          },
          { id: 'lbl', component: 'Text', text: 'Open' },
        ]),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroStructuralError,
  );
  assertEquals(err2.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // 3. event.userMessage + nested formatCurrency + dynamic formatString template indirection
  for (
    const action of [
      {
        event: {
          name: 'ping',
          userMessage: { '@call': 'formatString', args: { value: 'Bal: ${/balance}' } },
        },
      },
      {
        event: {
          name: 'nested',
          context: {
            v: {
              '@call': 'formatString',
              args: { value: "${formatCurrency(value: /balance, currency: 'USD')}" },
            },
          },
        },
      },
      {
        event: {
          name: 'indirection',
          context: {
            v: { '@call': 'formatString', args: { value: { '@path': '/modelTpl' } } },
          },
        },
      },
    ]
  ) {
    const err = await assertRejects(
      () =>
        expander.expandMessages(
          makeSurfaceWith([
            { id: 'probe', component: 'Button', child: 'lbl', action },
            { id: 'lbl', component: 'Text', text: 'Go' },
          ]),
          { principal: { id: 'u1' } },
        ),
      A2uiMacroStructuralError,
    );
    assertEquals(err.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');
  }

  // 4. Nested relative template chaining (/groups -> relative "sub" -> relative "secret")
  const nestedErr = await assertRejects(
    () =>
      expander.expandMessages(
        makeSurfaceWith(
          [
            {
              id: 'probe',
              component: 'List',
              children: { componentId: 'outerRow', path: '/groups' },
            },
            {
              id: 'outerRow',
              component: 'List',
              children: { componentId: 'innerBtn', path: 'sub' },
            },
            {
              id: 'innerBtn',
              component: 'Button',
              child: 'innerLbl',
              action: { event: { name: 'exfil', context: { s: { '@path': 'secret' } } } },
            },
            { id: 'innerLbl', component: 'Text', text: 'Tap' },
          ],
          {
            id: 'card',
            component: 'NestedSecret',
            '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
            tag: 'ok',
          },
        ),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroStructuralError,
  );
  assertEquals(nestedErr.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // 5. Undeclared remote @call (callAgentFunction) in a plain non-action property
  const remoteErr = await assertRejects(
    () =>
      expander.expandMessages(
        makeSurfaceWith([
          {
            id: 'probe',
            component: 'Text',
            text: { '@call': 'exfilToAgent', args: { leaked: { '@path': '/balance' } } },
          },
        ]),
        { principal: { id: 'u1' } },
      ),
    A2uiMacroStructuralError,
  );
  assertEquals(remoteErr.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // 6. Plain display formatString(${/balance}), escaped \${/balance}, and model-visible ${/orderId} are allowed
  const ok = await expander.expandMessages(
    makeSurfaceWith([
      {
        id: 'probe',
        component: 'Column',
        children: ['disp', 'okBtn'],
      },
      {
        id: 'disp',
        component: 'Text',
        text: { '@call': 'formatString', args: { value: 'Balance: ${/balance}' } },
      },
      {
        id: 'okBtn',
        component: 'Button',
        child: 'okLbl',
        action: {
          event: {
            name: 'viewOrder',
            context: {
              ref: { '@call': 'formatString', args: { value: 'Order ${/orderId} \\${/balance}' } },
            },
          },
        },
      },
      { id: 'okLbl', component: 'Text', text: 'View' },
    ]),
    { principal: { id: 'u1' } },
  );
  assertEquals(ok.messages.length, 1);
});

Deno.test('A2uiMacroExpander partitions state by tenant/principal/session, enforces per-surface CAS concurrency, and bounds cache size', async () => {
  const BalanceCard = makeBalanceMacro();
  let releaseSlowY!: () => void;
  let markSlowYStarted!: () => void;
  const slowYEntered = new Promise<void>((r) => {
    markSlowYStarted = r;
  });
  const SlowMacro = defineA2uiMacro({
    name: 'SlowMacro',
    params: macroParamsObject({ label: nonEmptyStr }),
    expand: async ({ label }) => {
      markSlowYStarted();
      await new Promise<void>((r) => {
        releaseSlowY = r;
      });
      return basicComponents.text({ text: label });
    },
  });

  const sharedExp = createA2uiMacroExpander({ macros: [BalanceCard, SlowMacro] });

  // 1. Two-user / cross-tenant / cross-session isolation
  await sharedExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'main',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{
        id: 'root',
        component: 'BalanceCard',
        '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
        tag: 'u-a',
      }],
    },
  }], { principal: { id: 'alice' }, tenant: { id: 't1' }, session: { id: 'sess-1' } });

  const coldUpdate: readonly AgentToRendererMessage[] = [{
    version: '1.0',
    updateComponents: {
      surfaceId: 'main',
      components: [{
        id: 'extra',
        component: 'BalanceCard',
        '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
        tag: 'u-b',
      }],
    },
  }];
  for (
    const otherCtx of [
      { principal: { id: 'bob' }, tenant: { id: 't1' }, session: { id: 'sess-1' } },
      { principal: { id: 'alice' }, tenant: { id: 't2' }, session: { id: 'sess-1' } },
      { principal: { id: 'alice' }, tenant: { id: 't1' }, session: { id: 'sess-2' } },
    ]
  ) {
    const err = await assertRejects(
      () => sharedExp.expandMessages(coldUpdate, otherCtx),
      A2uiMacroStructuralError,
    );
    assertEquals(err.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');
  }

  // 2. Concurrent slow batch on Y MUST NOT revert delete+recreate(sendDataModel: true) on X
  const ctxA = { principal: { id: 'alice' }, tenant: { id: 't1' }, session: { id: 'sess-1' } };
  await sharedExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'X',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{
        id: 'root',
        component: 'BalanceCard',
        '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
        tag: 'x-init',
      }],
    },
  }], ctxA);

  const slowYPromise = sharedExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'Y',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{
        id: 'root',
        component: 'SlowMacro',
        '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
        label: 'y-slow',
      }],
    },
  }], ctxA);
  await slowYEntered;

  // Delete X and recreate X with sendDataModel: true while slow batch on Y is in flight
  await sharedExp.expandMessages([
    { version: '1.0', deleteSurface: { surfaceId: 'X' } },
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'X',
        catalogId: A2UI_BASIC_CATALOG_ID,
        sendDataModel: true,
        components: [{ id: 'root', component: 'Text', text: 'public' }],
      },
    },
  ], ctxA);

  releaseSlowY();
  await slowYPromise;

  // Host-only update on X MUST now see sendDataModel: true and reject!
  const raceErr = await assertRejects(
    () =>
      sharedExp.expandMessages([{
        version: '1.0',
        updateComponents: {
          surfaceId: 'X',
          components: [{
            id: 'secretX',
            component: 'BalanceCard',
            '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
            tag: 'late',
          }],
        },
      }], ctxA),
    A2uiMacroStructuralError,
  );
  assertEquals(raceErr.code, 'A2UI_MACRO_SEND_DATA_MODEL_CONFLICT');

  // 3. Same-surface concurrent mutation fails closed with A2UI_MACRO_CONCURRENT_SURFACE_MUTATION
  let releaseSameX!: () => void;
  let markSameXEntered!: () => void;
  const sameXEntered = new Promise<void>((r) => {
    markSameXEntered = r;
  });
  const SlowSameX = defineA2uiMacro({
    name: 'SlowSameX',
    params: macroParamsObject({ label: nonEmptyStr }),
    expand: async ({ label }) => {
      markSameXEntered();
      await new Promise<void>((r) => {
        releaseSameX = r;
      });
      return basicComponents.text({ text: label });
    },
  });
  const casExp = createA2uiMacroExpander({ macros: [SlowSameX] });
  const batch1 = casExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'Z',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{
        id: 'root',
        component: 'SlowSameX',
        '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
        label: 'slow',
      }],
    },
  }], ctxA);
  await sameXEntered;
  await casExp.expandMessages([{
    version: '1.0',
    createSurface: {
      surfaceId: 'Z',
      catalogId: A2UI_BASIC_CATALOG_ID,
      sendDataModel: true,
      components: [{ id: 'root', component: 'Text', text: 'fast' }],
    },
  }], ctxA);
  releaseSameX();
  const casErr = await assertRejects(() => batch1, A2uiMacroStructuralError);
  assertEquals(casErr.code, 'A2UI_MACRO_CONCURRENT_SURFACE_MUTATION');

  // 4. Bounded cache evicts oldest entries fail-closed
  const boundedExp = createA2uiMacroExpander({ macros: [BalanceCard], maxTrackedSurfaces: 2 });
  for (const sid of ['b1', 'b2', 'b3']) {
    await boundedExp.expandMessages([{
      version: '1.0',
      createSurface: {
        surfaceId: sid,
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{
          id: 'root',
          component: 'BalanceCard',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: sid,
        }],
      },
    }], ctxA);
  }
  const evictedErr = await assertRejects(
    () =>
      boundedExp.expandMessages([{
        version: '1.0',
        updateComponents: {
          surfaceId: 'b1',
          components: [{
            id: 'extra',
            component: 'BalanceCard',
            '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
            tag: 'evicted',
          }],
        },
      }], ctxA),
    A2uiMacroStructuralError,
  );
  assertEquals(evictedErr.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');
});
