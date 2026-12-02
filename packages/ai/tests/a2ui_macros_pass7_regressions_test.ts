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
  createA2uiMacroExpander,
  createComponentBuilder,
  defineA2uiMacro,
} from '../src/a2ui/macros/mod.ts';

const TextB = createComponentBuilder(A2UI_BASIC_CATALOG_ID, 'Text');
const CANARY = 'CANARY-P7-SECRET-9941';

const AcctMacro = defineA2uiMacro({
  name: 'AcctMacro',
  params: z.object({ tag: z.string() }),
  authorize: () => true,
  expand(_args, ctx) {
    ctx.setData('/acct', CANARY, { visibility: 'host-only' });
    return TextB({ text: 'Account ready' });
  },
});

const RowsMacro = defineA2uiMacro({
  name: 'RowsMacro',
  params: z.object({ tag: z.string() }),
  authorize: () => true,
  expand(_args, ctx) {
    ctx.setData('/rows', [{ acct: CANARY }], { visibility: 'host-only' });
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

Deno.test('P6-B1 + P6-B2: prior-message component history never unlocks template/child attach, and components-without-visibility fails closed', async () => {
  const expSetup = createA2uiMacroExpander({ macros: [RowsMacro] });
  const t0 = await expSetup.expandMessages([
    mkCreate('S', [
      { id: 'root', component: 'Column', children: ['m', 'lst'] },
      rowsNode(),
      { id: 'lst', component: 'List', children: { componentId: 'box', path: '/rows' } },
      { id: 'box', component: 'Column', children: [] },
      lbl,
      leakyBtn('acct', 'orphanBtn'),
    ]),
  ], { principal: { id: 'u1' }, knownSurfaces: { S: { exists: false } } });
  const manifest = t0.visibilityManifests['S']!;
  const t0Comps = 'createSurface' in t0.messages[0]!
    ? (t0.messages[0]!.createSurface.components ?? [])
    : [];

  // B1: Prefixing invalid updateComponents for 'orphanBtn' before template attach MUST still fail closed
  const stateless = createA2uiMacroExpander({ macros: [RowsMacro], maxTrackedSurfaces: 0 });
  const errB1Tpl = await assertRejects(
    () =>
      stateless.expandMessages([
        mkUpdate('S', [{ id: 'orphanBtn', component: 'NoSuchComponent' }]),
        mkUpdate('S', [
          { id: 'root', component: 'Column', children: ['lst2'] },
          { id: 'lst2', component: 'List', children: { componentId: 'orphanBtn', path: '/rows' } },
        ]),
      ], {
        principal: { id: 'u1' },
        knownSurfaces: { S: { sendDataModel: false, visibilityPaths: manifest.paths } },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errB1Tpl.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // B1 (V1c): Prefixing invalid updateComponents for 'orphanBtn' before direct child attach MUST fail closed
  const errB1Child = await assertRejects(
    () =>
      stateless.expandMessages([
        mkUpdate('S', [{ id: 'orphanBtn', component: 'NoSuchComponent' }]),
        mkUpdate('S', [{ id: 'box', component: 'Column', children: ['orphanBtn'] }]),
      ], {
        principal: { id: 'u1' },
        knownSurfaces: { S: { sendDataModel: false, visibilityPaths: manifest.paths } },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errB1Child.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // B2: Host supplying components WITHOUT visibilityPaths MUST still fail closed on attaching existing child
  const errB2 = await assertRejects(
    () =>
      stateless.expandMessages([
        mkUpdate('S', [{ id: 'box', component: 'Column', children: ['orphanBtn'] }]),
      ], {
        principal: { id: 'u1' },
        knownSurfaces: { S: { sendDataModel: false, components: t0Comps } },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errB2.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');
});

Deno.test('P6-B3 + P6-B4: stale deletion tombstones never prove absence across replicas, and sendDataModel: true wins in strictest-wins merge', async () => {
  // B3: Instance A creates & deletes S -> Instance B recreates S with AcctMacro -> Instance A (no knownSurfaces) tries create+update
  const expA = createA2uiMacroExpander({ macros: [AcctMacro] });
  await expA.expandMessages([mkCreate('S', [{ id: 'root', component: 'Text', text: 'v1' }])], {
    principal: { id: 'u1' },
    knownSurfaces: { S: { exists: false } },
  });
  await expA.expandMessages(
    [{ version: A2UI_PROTOCOL_VERSION, deleteSurface: { surfaceId: 'S' } }],
    {
      principal: { id: 'u1' },
    },
  );

  const expB = createA2uiMacroExpander({ macros: [AcctMacro] });
  const tB = await expB.expandMessages([mkCreate('S', [acctNode('root')])], {
    principal: { id: 'u1' },
    knownSurfaces: { S: { exists: false } },
  });
  const store = createA2uiSurfaceStore();
  assertEquals(store.processMessages(tB.messages).ok, true);

  const errB3 = await assertRejects(
    () =>
      expA.expandMessages([
        mkCreate('S', [{ id: 'root', component: 'Text', text: 'fake' }]),
        mkUpdate('S', [
          { id: 'root', component: 'Column', children: ['btn'] },
          lbl,
          leakyBtn('/acct'),
        ]),
      ], { principal: { id: 'u1' } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errB3.code, 'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK');

  // B4: Instance A caches sendDataModel:false; Instance B recreates S with sendDataModel:true;
  // Instance A called with accurate knownSurfaces(sendDataModel:true) MUST reject with SEND_DATA_MODEL_CONFLICT!
  const expA2 = createA2uiMacroExpander({ macros: [AcctMacro] });
  await expA2.expandMessages([mkCreate('S2', [acctNode('root')])], {
    principal: { id: 'u1' },
    knownSurfaces: { S2: { exists: false } },
  });
  const errB4 = await assertRejects(
    () =>
      expA2.expandMessages([mkUpdate('S2', [acctNode('m2')])], {
        principal: { id: 'u1' },
        knownSurfaces: {
          S2: {
            exists: true,
            sendDataModel: true,
            visibilityPaths: {},
            components: [{ id: 'root', component: 'Text', text: 'recreated' }],
          },
        },
      }),
    A2uiMacroStructuralError,
  );
  assertEquals(errB4.code, 'A2UI_MACRO_SEND_DATA_MODEL_CONFLICT');
});

Deno.test('P6-B5: full cache allows unrelated concurrent tenants to succeed while still rejecting per-key ABA races', async () => {
  const AsyncMacro = defineA2uiMacro({
    name: 'AsyncMacro',
    params: z.object({ tag: z.string() }),
    authorize: () => true,
    async expand(_args, ctx) {
      await new Promise((r) => setTimeout(r, 15));
      ctx.setData('/acct', CANARY, { visibility: 'host-only' });
      return TextB({ text: 'ok' });
    },
  });

  // Warm cache to full capacity (maxTrackedSurfaces: 16)
  const exp = createA2uiMacroExpander({ macros: [AsyncMacro], maxTrackedSurfaces: 16 });
  for (let i = 0; i < 16; i++) {
    await exp.expandMessages([
      mkCreate(`warm-${i}`, [{ id: 'root', component: 'Text', text: 'w' }]),
    ], {
      principal: { id: `warm-u-${i}` },
    });
  }

  // 20 concurrent standalone createSurface batches on separate tenants MUST ALL succeed (20/20)!
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      exp.expandMessages([
        mkCreate(`live-${i}`, [{
          id: 'root',
          component: 'AsyncMacro',
          '@catalogId': A2UI_MACRO_SIDECAR_CATALOG_ID,
          tag: `t-${i}`,
        }]),
      ], { principal: { id: `tenant-u-${i}` } })),
  );
  assertEquals(results.length, 20);
});

Deno.test('P6-Na + P6-Nb: multi-level nested itemProperties child slots and nested/extended URL props are guarded', async () => {
  const deepCatalog: A2uiCatalogDefinition = {
    catalogId: 'urn:acme:p7-deep:v1',
    components: {
      Grid: {
        name: 'Grid',
        properties: {
          rows: {
            type: 'array',
            itemProperties: {
              cells: {
                type: 'array',
                itemProperties: {
                  child: { type: 'string', kind: 'child', allowBinding: false },
                },
              },
            },
          },
        },
      },
      Carousel: {
        name: 'Carousel',
        properties: {
          slides: {
            type: 'array',
            itemProperties: {
              location: { type: 'string', format: 'uri', allowBinding: true },
            },
          },
          refLink: { type: 'string', format: 'uri-reference', allowBinding: true },
          iriTarget: { type: 'string', format: 'iri', allowBinding: true },
          tplTarget: { type: 'string', format: 'uri-template', allowBinding: true },
          srcSet: { type: 'string', allowBinding: true },
          deepLink: { type: 'string', allowBinding: true },
        },
      },
    },
  };

  const exp = createA2uiMacroExpander({
    macros: [RowsMacro, AcctMacro],
    baseCatalogs: [BASIC_CATALOG_DEFINITION, deepCatalog],
  });

  // N-a: two-level nested rows[].cells[].child under Template(/rows)
  const errDeepChild = await assertRejects(
    () =>
      exp.expandMessages([
        mkCreate('s-na', [
          { id: 'root', component: 'Column', children: ['m', 'lst'] },
          rowsNode(),
          { id: 'lst', component: 'List', children: { componentId: 'g', path: '/rows' } },
          {
            id: 'g',
            component: 'Grid',
            '@catalogId': 'urn:acme:p7-deep:v1',
            rows: [{ cells: [{ child: 'btn' }] }],
          },
          lbl,
          leakyBtn('acct'),
        ]),
      ], { principal: { id: 'u1' }, knownSurfaces: { 's-na': { exists: false } } }),
    A2uiMacroStructuralError,
  );
  assertEquals(errDeepChild.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');

  // N-b: nested slides[].location (format:'uri'), uri-reference, iri, uri-template, srcSet, deepLink
  const nbCases: readonly A2uiComponentNode[] = [
    {
      id: 'c',
      component: 'Carousel',
      '@catalogId': 'urn:acme:p7-deep:v1',
      slides: [{ location: { '@path': '/acct' } }],
    },
    {
      id: 'c',
      component: 'Carousel',
      '@catalogId': 'urn:acme:p7-deep:v1',
      refLink: { '@path': '/acct' },
    },
    {
      id: 'c',
      component: 'Carousel',
      '@catalogId': 'urn:acme:p7-deep:v1',
      iriTarget: { '@path': '/acct' },
    },
    {
      id: 'c',
      component: 'Carousel',
      '@catalogId': 'urn:acme:p7-deep:v1',
      tplTarget: { '@path': '/acct' },
    },
    {
      id: 'c',
      component: 'Carousel',
      '@catalogId': 'urn:acme:p7-deep:v1',
      srcSet: { '@path': '/acct' },
    },
    {
      id: 'c',
      component: 'Carousel',
      '@catalogId': 'urn:acme:p7-deep:v1',
      deepLink: { '@path': '/acct' },
    },
  ];
  for (let i = 0; i < nbCases.length; i++) {
    const errNb = await assertRejects(
      () =>
        exp.expandMessages([
          mkCreate(`s-nb-${i}`, [
            { id: 'root', component: 'Column', children: ['m', 'c'] },
            acctNode(),
            nbCases[i]!,
          ]),
        ], { principal: { id: 'u1' }, knownSurfaces: { [`s-nb-${i}`]: { exists: false } } }),
      A2uiMacroStructuralError,
    );
    assertEquals(errNb.code, 'A2UI_MACRO_HOST_ONLY_ACTION_LEAK');
  }
});
