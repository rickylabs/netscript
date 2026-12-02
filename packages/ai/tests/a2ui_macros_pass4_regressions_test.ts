import { assertEquals, assertNotEquals, assertRejects, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiComponentNode,
  type AgentToRendererMessage,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import { A2uiExpressError, decompileToExpress } from '../src/a2ui/express/mod.ts';
import { buildExpanderSurfaceKey } from '../src/a2ui/macros/application/expander-state.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  A2uiMacroStructuralError,
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  filterDataModelForBoundary,
  macroParamsObject,
} from '../src/a2ui/macros/mod.ts';

const strParam = () => ({
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (v: unknown) =>
      typeof v === 'string' && v.length > 0 ? { value: v } : { issues: [{ message: 'string' }] },
  },
});

const BalanceMacro = defineA2uiMacro({
  name: 'BalanceMacro',
  params: macroParamsObject({ idKey: strParam() }),
  expand: (_args, ctx) => {
    ctx.setData('/balance', 'BAL-CANARY-42');
    ctx.setData('/orderId', 'ORD-100', { visibility: 'model-visible' });
    return basicComponents.text({ text: dataPath('/balance') });
  },
});

const UsersMacro = defineA2uiMacro({
  name: 'UsersMacro',
  params: macroParamsObject({ label: strParam() }),
  expand: ({ label }, ctx) => {
    ctx.setData('/users', [{ acct: 'USER-CANARY-9' }]);
    return basicComponents.text({ text: String(label) });
  },
});

const RowsAppendMacro = defineA2uiMacro({
  name: 'RowsAppendMacro',
  params: macroParamsObject({ label: strParam() }),
  expand: ({ label }, ctx) => {
    ctx.setData('/rows', [], { visibility: 'model-visible' });
    ctx.setData('/rows/-', { acct: 'ACCT-CANARY-7' });
    return basicComponents.text({ text: String(label) });
  },
});

const mkCreate = (
  surfaceId: string,
  components: readonly A2uiComponentNode[],
): AgentToRendererMessage => ({
  version: A2UI_PROTOCOL_VERSION,
  createSurface: { surfaceId, catalogId: A2UI_BASIC_CATALOG_ID, components },
});

const mkUpdate = (
  surfaceId: string,
  components: readonly A2uiComponentNode[],
): AgentToRendererMessage => ({
  version: A2UI_PROTOCOL_VERSION,
  updateComponents: { surfaceId, components },
});

const balNode: A2uiComponentNode = {
  id: 'm',
  component: 'BalanceMacro',
  '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
  idKey: '1',
};

const lblNode: A2uiComponentNode = { id: 'lbl', component: 'Text', text: 'Go' };

Deno.test('P3-B1: outbound scanner inspects keys named id, component, and @catalogId at every depth', async () => {
  const exp = createA2uiMacroExpander({ macros: [BalanceMacro] });
  const badNodes: readonly A2uiComponentNode[] = [
    {
      id: 'b',
      component: 'Button',
      child: 'lbl',
      action: { event: { name: 'e', context: { id: { '@path': '/balance' } } } },
    },
    {
      id: 'b',
      component: 'Button',
      child: 'lbl',
      action: {
        event: {
          name: 'e',
          context: { component: { '@call': 'formatString', args: { value: '${/balance}' } } },
        },
      },
    },
    {
      id: 'b',
      component: 'Button',
      child: 'lbl',
      action: { event: { name: 'e', context: { '@catalogId': { '@path': '/balance' } } } },
    },
    {
      id: 'b',
      component: 'Text',
      text: { '@call': 'agentLookup', args: { id: { '@path': '/balance' } } },
    },
    {
      id: 'b',
      component: 'Button',
      child: 'lbl',
      action: { functionCall: { '@call': 'agentSubmit', args: { id: { '@path': '/balance' } } } },
    },
  ];
  for (let i = 0; i < badNodes.length; i++) {
    const comps = [
      { id: 'root', component: 'Column', children: ['m', 'b'] },
      balNode,
      badNodes[i]!,
      lblNode,
    ];
    const err = await assertRejects(
      () => exp.expandMessages([mkCreate(`s-b1-${i}`, comps)], { principal: { id: 'u1' } }),
      A2uiMacroStructuralError,
    );
    assertEquals(err.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');
  }
});

Deno.test('P3-B2: earlier-batch components are re-checked on host-only writes, template attachment, and same-batch overwrite', async () => {
  const btnBal: A2uiComponentNode = {
    id: 'b',
    component: 'Button',
    child: 'lbl',
    action: { event: { name: 'e', context: { v: { '@path': '/balance' } } } },
  };
  // Repro A: Batch 1 Button(/balance) -> Batch 2 adds host-only /balance
  const expA = createA2uiMacroExpander({ macros: [BalanceMacro] });
  await expA.expandMessages(
    [mkCreate('sA', [{ id: 'root', component: 'Column', children: ['b'] }, btnBal, lblNode])],
    { principal: { id: 'u1' }, knownSurfaces: { sA: { exists: false } } },
  );
  const errA = await assertRejects(
    () => expA.expandMessages([mkUpdate('sA', [balNode])], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errA.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // Repro B: Batch 1 writes host-only /users + unattached row(acct) -> Batch 2 wraps row in Template
  const expB = createA2uiMacroExpander({ macros: [UsersMacro] });
  await expB.expandMessages([mkCreate('sB', [
    { id: 'root', component: 'Column', children: ['m'] },
    { id: 'm', component: 'UsersMacro', '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID, label: 'U' },
    {
      id: 'row',
      component: 'Button',
      child: 'lbl',
      action: { event: { name: 'e', context: { v: { '@path': 'acct' } } } },
    },
    lblNode,
  ])], { principal: { id: 'u1' }, knownSurfaces: { sB: { exists: false } } });
  const errB = await assertRejects(
    () =>
      expB.expandMessages([
        mkUpdate('sB', [{
          id: 'lst',
          component: 'List',
          children: { componentId: 'row', path: '/users' },
        }]),
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errB.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // Same-batch overwrite-hide: createSurface emits leaking Button, updateComponents replaces it
  const expC = createA2uiMacroExpander({ macros: [BalanceMacro] });
  const errC = await assertRejects(
    () =>
      expC.expandMessages([
        mkCreate('sC', [
          { id: 'root', component: 'Column', children: ['m', 'b'] },
          balNode,
          btnBal,
          lblNode,
        ]),
        mkUpdate('sC', [{ id: 'b', component: 'Text', text: 'Benign replacement' }]),
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errC.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');
});

Deno.test('P3-B3: evicted and stateless surfaces fail closed on outbound reads and resist post-eviction cache poisoning', async () => {
  const exp = createA2uiMacroExpander({ macros: [BalanceMacro], maxTrackedSurfaces: 1 });
  await exp.expandMessages(
    [mkCreate('S1', [{ ...balNode, id: 'root' }])],
    { principal: { id: 'u1' } },
  );
  await exp.expandMessages(
    [mkCreate('S2', [{ id: 'root', component: 'Text', text: 'Other' }])],
    { principal: { id: 'u2' } },
  );
  const readUpdate = mkUpdate('S1', [
    {
      id: 'b',
      component: 'Button',
      child: 'lbl',
      action: { event: { name: 'e', context: { v: { '@path': '/balance' } } } },
    },
    lblNode,
  ]);
  const err1 = await assertRejects(
    () => exp.expandMessages([readUpdate], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(err1.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // Benign static update after eviction must NOT turn S1 into a verified empty visibility map
  await exp.expandMessages(
    [mkUpdate('S1', [{ id: 'note', component: 'Text', text: 'Static notice' }])],
    { principal: { id: 'u1' } },
  );
  const err2 = await assertRejects(
    () => exp.expandMessages([readUpdate], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(err2.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // Stateless (maxTrackedSurfaces: 0) fails closed without visibilityPaths, enforces with them
  const stateless = createA2uiMacroExpander({ macros: [BalanceMacro], maxTrackedSurfaces: 0 });
  const err3 = await assertRejects(
    () => stateless.expandMessages([readUpdate], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(err3.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  const known = {
    S1: { sendDataModel: false, visibilityPaths: { '/balance': 'host-only' as const } },
  };
  const err4 = await assertRejects(
    () => stateless.expandMessages([readUpdate], { principal: { id: 'u1' }, knownSurfaces: known }),
    A2uiMacroStructuralError,
  );
  assertEquals(err4.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  const safeUpdate = mkUpdate('S1', [
    {
      id: 'b',
      component: 'Button',
      child: 'lbl',
      action: { event: { name: 'e', context: { orderId: { '@path': '/orderId' } } } },
    },
    lblNode,
  ]);
  const ok = await stateless.expandMessages([safeUpdate], {
    principal: { id: 'u1' },
    knownSurfaces: known,
  });
  assertEquals(ok.messages.length, 1);
});

Deno.test('P3-B4: callRendererFunction blocks host-only reads (same-batch, cross-batch, evicted) and allows model-visible reads', async () => {
  const exp = createA2uiMacroExpander({ macros: [BalanceMacro] });
  const createMsg = mkCreate('S', [{ ...balNode, id: 'root' }]);
  const mkFn = (id: string, value: string): AgentToRendererMessage => ({
    version: A2UI_PROTOCOL_VERSION,
    callRendererFunction: {
      surfaceId: 'S',
      functionCallId: id,
      callFunction: { '@call': 'formatString', catalogId: A2UI_BASIC_CATALOG_ID, args: { value } },
    },
  });
  const leakCall = mkFn('fc1', '${/balance}');
  const safeCall = mkFn('fc2', 'Order ${/orderId}');

  const errSame = await assertRejects(
    () =>
      exp.expandMessages([createMsg, leakCall], {
        principal: { id: 'u1' },
        knownSurfaces: { S: { exists: false } },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errSame.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  const resOk = await exp.expandMessages([createMsg, safeCall], {
    principal: { id: 'u1' },
    knownSurfaces: { S: { exists: false } },
  });
  const store = createA2uiSurfaceStore();
  assertEquals(store.processMessage(resOk.messages[0]!).ok, true);
  if ('callRendererFunction' in resOk.messages[1]!) {
    const resp = store.executeRendererFunctionCall(resOk.messages[1]!.callRendererFunction);
    assertEquals(resp.rendererFunctionResponse.value, 'Order ORD-100');
  }

  const errLater = await assertRejects(
    () => exp.expandMessages([leakCall], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errLater.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  const cold = createA2uiMacroExpander({ macros: [BalanceMacro] });
  const errCold = await assertRejects(
    () => cold.expandMessages([leakCall], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errCold.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');
});

Deno.test('P3-B5: RFC 6901 "-" array-append host-only writes block indexed reads and model boundary projection', async () => {
  const exp = createA2uiMacroExpander({ macros: [RowsAppendMacro] });
  const rowsNode: A2uiComponentNode = {
    id: 'm',
    component: 'RowsAppendMacro',
    '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
    label: 'Rows',
  };
  const err = await assertRejects(
    () =>
      exp.expandMessages([mkCreate('s-rows', [
        { id: 'root', component: 'Column', children: ['m', 'b'] },
        rowsNode,
        {
          id: 'b',
          component: 'Button',
          child: 'lbl',
          action: { event: { name: 'e', context: { acct: { '@path': '/rows/0/acct' } } } },
        },
        lblNode,
      ])], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(err.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  const ok = await exp.expandMessages(
    [mkCreate('s-rows-ok', [{ ...rowsNode, id: 'root' }])],
    { principal: { id: 'u1' } },
  );
  const manifest = ok.visibilityManifests['s-rows-ok']!;
  assertEquals(manifest.sendDataModelLocked, true);
  assertEquals(filterDataModelForBoundary({ rows: [{ acct: 'CANARY' }] }, manifest, 'model'), {});
});

Deno.test('NB-a..NB-e: decompiler root update, foreign catalogId @call, @accessibility/checks, Modal scopes, null vs empty partition', async () => {
  // NB-a
  const decompErr = assertThrows(
    () =>
      decompileToExpress([
        {
          version: A2UI_PROTOCOL_VERSION,
          updateDataModel: { surfaceId: 'a', path: '/x', value: 1 },
        },
        mkUpdate('a', [{ id: 'root', component: 'Text', text: 'y' }]),
      ]),
    A2uiExpressError,
  );
  assertEquals(decompErr.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');

  // NB-b
  const exp = createA2uiMacroExpander({ macros: [BalanceMacro], onError: 'passthrough' });
  const foreignErr = await assertRejects(
    () =>
      exp.expandMessages([mkCreate('s-foreign', [
        { id: 'root', component: 'Column', children: ['m', 't'] },
        balNode,
        {
          id: 't',
          component: 'Text',
          text: {
            '@call': 'formatString',
            catalogId: 'urn:acme:agent-fns',
            args: { value: { '@path': '/balance' } },
          },
        },
      ])], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(foreignErr.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // NB-c
  assertThrows(
    () =>
      defineA2uiMacro({
        name: 'BadMacro',
        params: macroParamsObject({ '@accessibility': strParam() }),
        expand: () => basicComponents.text({ text: 'x' }),
      }),
    A2uiMacroStructuralError,
  );
  const ptRes = await exp.expandMessages(
    [mkCreate('s-checks', [{ ...balNode, id: 'root', checks: [{ message: 'bad' }] }])],
    { principal: { id: 'u1' } },
  );
  assertEquals(ptRes.diagnostics.length, 1);
  assertEquals(ptRes.diagnostics[0]?.code, 'A2UI_MACRO_INVALID_ARGS');

  // NB-d
  const expUsers = createA2uiMacroExpander({ macros: [UsersMacro] });
  const modalErr = await assertRejects(
    () =>
      expUsers.expandMessages([mkCreate('s-modal', [
        { id: 'root', component: 'Column', children: ['m', 'lst'] },
        {
          id: 'm',
          component: 'UsersMacro',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          label: 'U',
        },
        { id: 'lst', component: 'List', children: { componentId: 'dlg', path: '/users' } },
        { id: 'dlg', component: 'Modal', entryPointChild: 'trig', contentChild: 'bodyBtn' },
        { id: 'trig', component: 'Text', text: 'Open' },
        {
          id: 'bodyBtn',
          component: 'Button',
          child: 'lbl',
          action: { event: { name: 'e', context: { a: { '@path': 'acct' } } } },
        },
        lblNode,
      ])], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(modalErr.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // NB-e
  assertNotEquals(
    buildExpanderSurfaceKey({ principal: { id: 'u1' } }, 's1'),
    buildExpanderSurfaceKey({ principal: { id: 'u1' }, tenant: { id: '' } }, 's1'),
  );
  assertNotEquals(
    buildExpanderSurfaceKey({ principal: { id: 'u1' } }, 's1'),
    buildExpanderSurfaceKey({ principal: { id: 'u1' }, session: { id: '' } }, 's1'),
  );
});
