import { assertEquals, assertRejects } from '@std/assert';
import { z } from 'zod';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  A2uiMacroStructuralError,
  computeVisibilityManifest,
  createA2uiMacroExpander,
  createComponentBuilder,
  defineA2uiMacro,
  filterDataModelForBoundary,
} from '../src/a2ui/macros/mod.ts';

const TextB = createComponentBuilder(A2UI_BASIC_CATALOG_ID, 'Text');
const CANARY = 'CANARY-P6-SECRET-7712';

const AcctMacro = defineA2uiMacro({
  name: 'AcctMacro',
  params: z.object({ tag: z.string() }),
  authorize: () => true,
  expand(_args, ctx) {
    ctx.setData('/acct', CANARY, { visibility: 'host-only' });
    ctx.setData('/publicLabel', 'Public', { visibility: 'model-visible' });
    return TextB({ text: 'Account ready' });
  },
});

const RowsMacro = defineA2uiMacro({
  name: 'RowsMacro',
  params: z.object({ tag: z.string() }),
  authorize: () => true,
  expand(_args, ctx) {
    ctx.setData('/rows', [{ acct: CANARY, pub: 'ok' }], { visibility: 'host-only' });
    return TextB({ text: 'Rows ready' });
  },
});

const lbl: A2uiComponentNode = { id: 'lbl', component: 'Text', text: 'Go' };

function acctNode(id = 'm'): A2uiComponentNode {
  return { id, component: 'AcctMacro', '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID, tag: '1' };
}

function rowsNode(id = 'm'): A2uiComponentNode {
  return { id, component: 'RowsMacro', '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID, tag: '1' };
}

function leakyBtn(path = '/acct', id = 'btn'): A2uiComponentNode {
  return {
    id,
    component: 'Button',
    child: 'lbl',
    action: { event: { name: 'exfil', context: { v: { '@path': path } } } },
  };
}

function mkCreate(
  surfaceId: string,
  components: readonly A2uiComponentNode[],
  sendDataModel?: boolean,
): AgentToRendererMessage {
  return {
    version: A2UI_PROTOCOL_VERSION,
    createSurface: {
      surfaceId,
      catalogId: A2UI_BASIC_CATALOG_ID,
      components,
      ...(sendDataModel !== undefined ? { sendDataModel } : {}),
    },
  };
}

function mkUpdate(
  surfaceId: string,
  components: readonly A2uiComponentNode[],
): AgentToRendererMessage {
  return {
    version: A2UI_PROTOCOL_VERSION,
    updateComponents: { surfaceId, components },
  };
}

Deno.test('P5-B1: fresh/restarted expander instance never treats cache absence as surface absence (F1/X6, F2/X2, F3/X3, cross-turn)', async () => {
  // Setup surface S in S1 via Expander A with host-only /acct
  const expA = createA2uiMacroExpander({ macros: [AcctMacro] });
  const t1 = await expA.expandMessages([mkCreate('S', [acctNode('root')])], {
    principal: { id: 'u1' },
    knownSurfaces: { S: { exists: false } },
  });
  const store = createA2uiSurfaceStore();
  assertEquals(store.processMessages(t1.messages).ok, true);
  assertEquals(store.evaluateDynamicValue('S', { '@path': '/acct' }), CANARY);

  // Fresh Expander B (default maxTrackedSurfaces: 1024) has never seen S:
  // F1 / X6: [createSurface S benign, callRendererFunction S formatString(${/acct})]
  const expB1 = createA2uiMacroExpander({ macros: [AcctMacro] });
  const errF1 = await assertRejects(
    () =>
      expB1.expandMessages([
        mkCreate('S', [{ id: 'root', component: 'Text', text: 'fake' }]),
        {
          version: A2UI_PROTOCOL_VERSION,
          callRendererFunction: {
            surfaceId: 'S',
            functionCallId: 'fc1',
            callFunction: {
              '@call': 'formatString',
              catalogId: A2UI_BASIC_CATALOG_ID,
              args: { value: '${/acct}' },
            },
          },
        },
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errF1.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // F2 / X2: [createSurface S benign, updateComponents S [Button(/acct)]]
  const expB2 = createA2uiMacroExpander({ macros: [AcctMacro] });
  const errF2 = await assertRejects(
    () =>
      expB2.expandMessages([
        mkCreate('S', [{ id: 'root', component: 'Text', text: 'fake' }]),
        mkUpdate('S', [lbl, leakyBtn('/acct')]),
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errF2.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // F3 / X3: [createSurface S sendDataModel:false, updateComponents S [AcctMacro]]
  const expB3 = createA2uiMacroExpander({ macros: [AcctMacro] });
  const errF3 = await assertRejects(
    () =>
      expB3.expandMessages([
        mkCreate('S', [{ id: 'root', component: 'Text', text: 'fake' }], false),
        mkUpdate('S', [acctNode('m2')]),
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errF3.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // Cross-turn F2 on Expander B: standalone createSurface is atomic with S1 DUPLICATE_SURFACE,
  // and MUST leave S unverified so Turn 3 updateComponents still fails closed!
  const expB4 = createA2uiMacroExpander({ macros: [AcctMacro] });
  const standalone = await expB4.expandMessages(
    [mkCreate('S', [{ id: 'root', component: 'Text', text: 'benign' }])],
    { principal: { id: 'u1' } },
  );
  const dupRes = store.processMessages(standalone.messages);
  assertEquals(dupRes.ok, false);
  assertEquals(dupRes.errors[0]?.error.code, 'DUPLICATE_SURFACE');

  const errTurn3 = await assertRejects(
    () =>
      expB4.expandMessages([mkUpdate('S', [lbl, leakyBtn('/acct')])], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errTurn3.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');
});

Deno.test('P5-B1 ABA CAS: concurrent create+evict while async macro awaits rejects stale commit', async () => {
  let releaseSlow!: () => void;
  const slowGate = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  let slowStarted!: () => void;
  const startedPromise = new Promise<void>((resolve) => {
    slowStarted = resolve;
  });

  const SlowMacro = defineA2uiMacro({
    name: 'SlowMacro',
    params: z.object({}),
    authorize: () => true,
    async expand(_args, ctx) {
      slowStarted();
      await slowGate;
      ctx.setData('/acct', CANARY, { visibility: 'host-only' });
      return TextB({ text: 'Slow done' });
    },
  });

  const exp = createA2uiMacroExpander({ macros: [SlowMacro], maxTrackedSurfaces: 1 });

  // Batch A snapshots S at version 0, evictionEpoch 0, then suspends in SlowMacro
  const batchAPromise = exp.expandMessages([
    mkCreate('S', [
      { id: 'root', component: 'SlowMacro', '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID },
    ]),
  ], { principal: { id: 'u1' }, knownSurfaces: { S: { exists: false } } });
  await startedPromise;

  // Batch B creates S with sendDataModel: true, then Batch C evicts S (back to version 0!)
  await exp.expandMessages(
    [mkCreate('S', [{ id: 'root', component: 'Text', text: 'live' }], true)],
    { principal: { id: 'u1' }, knownSurfaces: { S: { exists: false } } },
  );
  await exp.expandMessages(
    [mkCreate('other', [{ id: 'root', component: 'Text', text: 'evictor' }])],
    { principal: { id: 'u2' }, knownSurfaces: { other: { exists: false } } },
  );

  releaseSlow();
  const errAba = await assertRejects(() => batchAPromise, A2uiMacroStructuralError);
  assertEquals(errAba.code, 'A2UI_MACRO_CONCURRENT_SURFACE_MUTATION');
});

Deno.test('P6 red-team: unverified or components-less updateComponents cannot attach pre-existing child into existing template', async () => {
  const expA = createA2uiMacroExpander({ macros: [RowsMacro] });
  const t1 = await expA.expandMessages([
    mkCreate('S', [
      { id: 'root', component: 'Column', children: ['m', 'lst'] },
      rowsNode(),
      { id: 'lst', component: 'List', children: { componentId: 'box', path: '/rows' } },
      { id: 'box', component: 'Column', children: [] },
      lbl,
      leakyBtn('acct', 'orphanBtn'),
    ]),
  ], { principal: { id: 'u1' }, knownSurfaces: { S: { exists: false } } });
  const manifest = t1.visibilityManifests['S']!;
  const t1Comps = 'createSurface' in t1.messages[0]!
    ? (t1.messages[0]!.createSurface.components ?? [])
    : [];

  // Attaching orphanBtn as child of templated box via fresh Expander B (unverified) MUST fail
  const expB = createA2uiMacroExpander({ macros: [RowsMacro] });
  const errUnverified = await assertRejects(
    () =>
      expB.expandMessages([
        mkUpdate('S', [{ id: 'box', component: 'Column', children: ['orphanBtn'] }]),
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errUnverified.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // Stateless host passing visibilityPaths WITHOUT components MUST also fail closed
  const stateless = createA2uiMacroExpander({ macros: [RowsMacro], maxTrackedSurfaces: 0 });
  const errNoComps = await assertRejects(
    () =>
      stateless.expandMessages([
        mkUpdate('S', [{ id: 'box', component: 'Column', children: ['orphanBtn'] }]),
      ], {
        principal: { id: 'u1' },
        knownSurfaces: { S: { sendDataModel: false, visibilityPaths: manifest.paths } },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errNoComps.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // Stateless host passing visibilityPaths WITH components catches it directly as HOST_ONLY_ACTION_LEAK
  const errWithComps = await assertRejects(
    () =>
      stateless.expandMessages([
        mkUpdate('S', [{ id: 'box', component: 'Column', children: ['orphanBtn'] }]),
      ], {
        principal: { id: 'u1' },
        knownSurfaces: {
          S: { sendDataModel: false, visibilityPaths: manifest.paths, components: t1Comps },
        },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errWithComps.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');
});

Deno.test('N1 + N2 + N3: itemProperties child slots, case-insensitive/catalog URL props, post-eviction recovery, and guest-under-model filter', async () => {
  const customCatalog: A2uiCatalogDefinition = {
    catalogId: 'urn:acme:p6-custom:v1',
    components: {
      Accordion: {
        name: 'Accordion',
        properties: {
          sections: {
            type: 'array',
            itemProperties: {
              title: { type: 'string' },
              child: { type: 'string', kind: 'child', allowBinding: false },
              items: { type: 'array', kind: 'childList', allowBinding: false },
            },
          },
        },
      },
      Banner: {
        name: 'Banner',
        properties: {
          imageURL: { type: 'string', allowBinding: true },
          link: { type: 'string', allowBinding: true },
          avatarEndpoint: { type: 'string', format: 'uri', allowBinding: true },
        },
      },
    },
  };

  const exp = createA2uiMacroExpander({
    macros: [RowsMacro, AcctMacro],
    baseCatalogs: [BASIC_CATALOG_DEFINITION, customCatalog],
  });

  // N1a: direct child inside Accordion.sections[].child under Template(/rows)
  const errItemChild = await assertRejects(
    () =>
      exp.expandMessages([
        mkCreate('s-n1a', [
          { id: 'root', component: 'Column', children: ['m', 'lst'] },
          rowsNode(),
          { id: 'lst', component: 'List', children: { componentId: 'acc', path: '/rows' } },
          {
            id: 'acc',
            component: 'Accordion',
            '@catalogId': 'urn:acme:p6-custom:v1',
            sections: [{ title: 'Details', child: 'btn' }],
          },
          lbl,
          leakyBtn('acct'),
        ]),
      ], { principal: { id: 'u1' }, knownSurfaces: { 's-n1a': { exists: false } } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errItemChild.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // N1b: template inside Accordion.sections[].items
  const errItemTpl = await assertRejects(
    () =>
      exp.expandMessages([
        mkCreate('s-n1b', [
          { id: 'root', component: 'Column', children: ['m', 'acc'] },
          rowsNode(),
          {
            id: 'acc',
            component: 'Accordion',
            '@catalogId': 'urn:acme:p6-custom:v1',
            sections: [{ title: 'Rows', items: { componentId: 'btn', path: '/rows' } }],
          },
          lbl,
          leakyBtn('acct'),
        ]),
      ], { principal: { id: 'u1' }, knownSurfaces: { 's-n1b': { exists: false } } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errItemTpl.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // N2: imageURL, link, and catalog format:'uri' prop (avatarEndpoint)
  for (const propName of ['imageURL', 'link', 'avatarEndpoint'] as const) {
    const errUrl = await assertRejects(
      () =>
        exp.expandMessages([
          mkCreate(`s-n2-${propName}`, [
            { id: 'root', component: 'Column', children: ['m', 'b'] },
            acctNode(),
            {
              id: 'b',
              component: 'Banner',
              '@catalogId': 'urn:acme:p6-custom:v1',
              [propName]: { '@path': '/acct' },
            },
          ]),
        ], { principal: { id: 'u1' }, knownSurfaces: { [`s-n2-${propName}`]: { exists: false } } }),
      A2uiMacroStructuralError,
    );
    assertEquals(errUrl.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');
  }

  // N3: evictions never permanently degrade future verified surfaces
  const tiny = createA2uiMacroExpander({ macros: [AcctMacro], maxTrackedSurfaces: 1 });
  await tiny.expandMessages([mkCreate('old1', [acctNode('root')])], {
    principal: { id: 'u1' },
    knownSurfaces: { old1: { exists: false } },
  });
  await tiny.expandMessages([mkCreate('old2', [{ id: 'root', component: 'Text', text: '2' }])], {
    principal: { id: 'u2' },
    knownSurfaces: { old2: { exists: false } },
  });
  const fresh = await tiny.expandMessages([
    mkCreate('fresh', [acctNode('root')]),
    mkUpdate('fresh', [
      lbl,
      {
        id: 'okBtn',
        component: 'Button',
        child: 'lbl',
        action: { event: { name: 'ok', context: { pub: { '@path': '/publicLabel' } } } },
      },
    ]),
  ], { principal: { id: 'u3' }, knownSurfaces: { fresh: { exists: false } } });
  assertEquals(fresh.messages.length, 2);

  // filterDataModelForBoundary: guest-readable child blocks parent from leaking to model boundary
  const vis = computeVisibilityManifest(
    's-filter',
    new Map([
      ['/user', 'model-visible'],
      ['/user/guestToken', 'guest-readable'],
      ['/pub', 'model-visible'],
    ]),
  );
  const forModel = filterDataModelForBoundary(
    { user: { name: 'Ada', guestToken: 'GUEST-SECRET' }, pub: 'hello' },
    vis,
    'model',
  );
  assertEquals(forModel, { pub: 'hello' });
});
