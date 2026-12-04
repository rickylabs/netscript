import { assertEquals, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '@netscript/ai/a2ui';
import {
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  eventAction,
  flattenBuilderTree,
  macroParamsObject,
} from '@netscript/ai/a2ui/macros';
import { componentContracts } from '../contracts.ts';
import {
  type A2uiCatalogLike,
  compileFreshUiA2uiCatalog,
  composeA2uiCatalogs,
  contractNameToA2uiName,
  createFreshUiComponentBuilder,
  FRESH_UI_A2UI_CATALOG,
  FRESH_UI_A2UI_CATALOG_ID,
  freshUiComponents,
} from '../src/a2ui/mod.ts';
import type { ComponentContract, ContractProp } from '../src/contracts/component-contract.ts';

const UAX31_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

Deno.test('compileFreshUiA2uiCatalog preserves the shipped wire catalog vocabularies and provenance', () => {
  const catalog = compileFreshUiA2uiCatalog(componentContracts);
  assertEquals(catalog.catalogId, FRESH_UI_A2UI_CATALOG_ID);
  assertEquals(JSON.stringify(FRESH_UI_A2UI_CATALOG), JSON.stringify(catalog));

  assertEquals(Object.keys(catalog.components).length, 87);

  for (const [name, schema] of Object.entries(catalog.components)) {
    assertEquals(UAX31_RE.test(name), true, `invalid component name ${name}`);
    assertEquals(schema.name, name);
    assertEquals(schema.specId.length > 0, true, `missing specId on ${name}`);
    for (const propName of Object.keys(schema.properties ?? {})) {
      assertEquals(UAX31_RE.test(propName), true, `invalid prop ${name}.${propName}`);
    }
  }

  const badge = catalog.components['Badge']!;
  assertEquals(badge.specId, 'D2');
  assertEquals(badge.contractName, 'badge');
  assertEquals(badge.properties?.variant?.allowBinding, false);
  assertEquals(Array.isArray(badge.properties?.variant?.enum), true);
  assertEquals(badge.properties?.emphasis?.allowBinding, false);
  assertEquals(badge.properties?.label?.allowBinding, true);

  const codeBlock = catalog.components['CodeBlock']!;
  assertEquals(codeBlock.specId, 'D8');
  assertEquals(codeBlock.properties?.lang?.allowBinding, true);
  assertEquals(codeBlock.properties?.code?.allowBinding, true);
  assertEquals(codeBlock.properties?.filename?.allowBinding, true);
  assertEquals(codeBlock.properties?.footerContent?.kind, 'child');
  assertEquals(codeBlock.properties?.lines?.type, 'array');
  assertEquals(codeBlock.properties?.lines?.allowBinding, true);

  const statsGrid = catalog.components['StatsGrid']!;
  assertEquals(statsGrid.specId, 'L3');
  assertEquals(statsGrid.properties?.columns !== undefined, true);
  assertEquals(statsGrid.properties?.variant !== undefined, true);

  const alert = catalog.components['Alert']!;
  assertEquals(alert.specId, 'B1');
  assertEquals(alert.properties?.title?.kind, 'child');
  assertEquals(alert.properties?.action?.kind, 'child');
  assertEquals(alert.properties?.toneLabel?.allowBinding, true);

  const dataTable = catalog.components['DataTable']!;
  assertEquals(dataTable.properties?.onSelectionChange, undefined);
  assertEquals(dataTable.properties?.renderBulkActions, undefined);
  assertEquals(dataTable.properties?.renderRowActions, undefined);
  assertEquals(dataTable.properties?.action?.kind, 'action');

  const pageHeader = catalog.components['PageHeader']!;
  assertEquals(pageHeader.properties?.actions?.kind, 'childList');
  assertEquals(pageHeader.properties?.main?.kind, 'childList');

  assertEquals(
    JSON.stringify(compileFreshUiA2uiCatalog(componentContracts)),
    JSON.stringify(catalog),
  );
});

Deno.test('copy-owned host contracts do not become model-authored components via catalog filters', () => {
  const names = componentContracts.components
    .filter((contract) => contract.specId.startsWith('registry:'))
    .map((contract) => contract.name);
  const catalog = compileFreshUiA2uiCatalog(componentContracts, {
    include: names,
    includeUnshipped: true,
    installedLock: { items: names },
  });
  assertEquals(Object.keys(catalog.components), []);
  for (const name of names) {
    assertEquals(FRESH_UI_A2UI_CATALOG.components[contractNameToA2uiName(name)], undefined);
  }
});

Deno.test('compileFreshUiA2uiCatalog supports fresh-ui.lock.json filtering, app contracts, prototype safety, and composeA2uiCatalogs', () => {
  const appContract: ComponentContract = {
    name: 'approval-card',
    specId: 'APP-1',
    category: 'app',
    priority: 'P1',
    shipped: true,
    props: Object.fromEntries<ContractProp>([
      ['title', { kind: 'text', required: true }],
      ['status', { kind: 'enum', values: ['pending', 'approved', 'rejected'] }],
      ['constructor', { kind: 'text' }],
      ['prototype', { kind: 'text' }],
      ['onApprove', { kind: 'callback' }],
    ]),
    parts: [{ name: 'root' }],
    attributes: {},
    booleans: [],
    slots: [],
    apg: 'native',
    keyboard: [],
    tokenRoles: ['card-bg', 'card-border'],
    notes: [],
  };

  const filtered = compileFreshUiA2uiCatalog(componentContracts, {
    installedLock: { items: { badge: { version: 1 }, 'code-block': { version: 1 } } },
    appContracts: [appContract],
  });
  assertEquals(Object.keys(filtered.components).sort(), ['ApprovalCard', 'Badge', 'CodeBlock']);
  assertEquals(filtered.components['ApprovalCard']?.requiredProps, ['title']);
  assertEquals(filtered.components['ApprovalCard']?.properties?.action?.kind, 'action');
  assertEquals(
    Object.hasOwn(filtered.components['ApprovalCard']?.properties ?? {}, 'constructor'),
    false,
  );
  assertEquals(
    Object.hasOwn(filtered.components['ApprovalCard']?.properties ?? {}, 'prototype'),
    false,
  );

  assertThrows(
    () =>
      compileFreshUiA2uiCatalog(componentContracts, {
        include: ['badge'],
        appContracts: [{ ...appContract, name: 'badge' }],
      }),
    Error,
    'Duplicate A2UI component "Badge"',
  );

  const composed = composeA2uiCatalogs(BASIC_CATALOG_DEFINITION, filtered, filtered, undefined);
  assertEquals(composed.length, 2);
  assertEquals(composed[0]?.catalogId, A2UI_BASIC_CATALOG_ID);
  assertEquals(composed[1]?.catalogId, FRESH_UI_A2UI_CATALOG_ID);

  assertThrows(
    () =>
      composeA2uiCatalogs<A2uiCatalogLike>(filtered, {
        catalogId: FRESH_UI_A2UI_CATALOG_ID,
        title: 'Conflicting',
        components: {},
      }),
    Error,
    'Conflicting duplicate',
  );

  // Cyclic objects inside duplicate catalogs never stack-overflow; fail closed as conflicting.
  const cyclic: Record<string, unknown> = {
    catalogId: 'https://acme.example/cyclic',
    components: {},
  };
  cyclic.self = cyclic;
  const cyclic2: Record<string, unknown> = {
    catalogId: 'https://acme.example/cyclic',
    components: {},
  };
  cyclic2.self = cyclic2;
  assertThrows(
    () =>
      composeA2uiCatalogs(
        cyclic as unknown as typeof filtered,
        cyclic2 as unknown as typeof filtered,
      ),
    Error,
    'Conflicting duplicate',
  );
  assertEquals(contractNameToA2uiName('tool-call-card'), 'ToolCallCard');
});

Deno.test('all colocated freshUiComponents builders produce nodes validated by A2uiSurfaceStore against FRESH_UI_A2UI_CATALOG', () => {
  const catalogs = composeA2uiCatalogs(BASIC_CATALOG_DEFINITION, FRESH_UI_A2UI_CATALOG);
  const store = createA2uiSurfaceStore({ catalogs });

  const rootBuilder = basicComponents.column({
    children: [
      freshUiComponents.pageHeader({
        variant: 'with-status',
        title: basicComponents.text({ text: 'Incident Overview' }),
        status: freshUiComponents.badge({
          label: dataPath('/severity'),
          variant: 'destructive',
          emphasis: 'strong',
        }),
      }),
      freshUiComponents.alert({
        variant: 'warning',
        emphasis: 'subtle',
        title: basicComponents.text({ text: 'Elevated error rate' }),
        toneLabel: 'Warning',
      }),
      freshUiComponents.statsGrid({
        variant: 'hero',
        columns: '3',
        delta: 'up',
        joined: 'true',
        label: basicComponents.text({ text: 'Latency' }),
        value: basicComponents.text({ text: dataPath('/latency') }),
      }),
      freshUiComponents.card({
        variant: 'default',
        size: 'md',
        interactive: false,
        children: [
          freshUiComponents.avatar({
            name: 'Ada',
            size: 'sm',
            content: 'initials',
            status: 'online',
          }),
          freshUiComponents.button({
            label: 'Acknowledge',
            variant: 'primary',
            size: 'sm',
            action: eventAction('incident.ack'),
          }),
          freshUiComponents.codeBlock({
            code: dataPath('/snippet'),
            lang: 'ts',
            filename: 'handler.ts',
            variant: 'single',
            copy: true,
            lineNumbers: true,
          }),
          freshUiComponents.chart({
            type: 'area',
            data: dataPath('/points'),
            series: dataPath('/series'),
            title: 'Throughput',
          }),
          freshUiComponents.chartBlock({
            variant: 'bar',
            tone: 'primary',
            data: dataPath('/bars'),
            title: 'Regions',
          }),
          freshUiComponents.citationChip({
            index: 1,
            href: 'https://docs.acme.example/runbook',
            active: true,
          }),
          freshUiComponents.dataTable({
            columns: dataPath('/columns'),
            rows: dataPath('/rows'),
            state: 'default',
            action: eventAction('table.select'),
          }),
          freshUiComponents.detailLayout({
            breakpoint: 'desktop',
            aside: freshUiComponents.panel({
              variant: 'muted',
              children: [basicComponents.text({ text: 'Aside' })],
            }),
            children: [
              freshUiComponents.donut({
                segments: '3',
                tone: 'success',
                data: dataPath('/donut'),
                total: '99%',
              }),
              freshUiComponents.emptyState({
                media: 'icon',
                size: 'sm',
                heading: basicComponents.text({ text: 'None' }),
              }),
              freshUiComponents.inlineNotice({
                variant: 'info',
                children: [basicComponents.text({ text: 'Synced' })],
              }),
              freshUiComponents.item({
                variant: 'outline',
                size: 'sm',
                title: basicComponents.text({ text: 'Row' }),
              }),
              freshUiComponents.progress({ variant: 'primary', size: 'md', value: 75, max: 100 }),
              freshUiComponents.prose({ children: 'Summary **markdown**', streaming: false }),
              freshUiComponents.sectionDivider({ align: 'start', label: 'Details' }),
              freshUiComponents.separator({ orientation: 'horizontal', variant: 'subtle' }),
              freshUiComponents.table({
                columns: dataPath('/columns'),
                rows: dataPath('/rows'),
                variant: 'data',
              }),
              freshUiComponents.toolCallCard({ status: 'done', open: 'true' }),
            ],
          }),
        ],
      }),
    ],
  });

  const nodes = flattenBuilderTree(rootBuilder, 'root', A2UI_BASIC_CATALOG_ID, new Set());
  const res = store.processMessage({
    version: A2UI_PROTOCOL_VERSION,
    createSurface: {
      surfaceId: 'fresh-ui-showcase',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: nodes,
      dataModel: {
        severity: 'SEV-1',
        latency: '42ms',
        snippet: 'export const ok = true;',
        points: [],
        series: [],
        bars: [],
        columns: [],
        rows: [],
        donut: [],
      },
    },
  });
  assertEquals(res.ok, true, res.ok ? '' : JSON.stringify(res.errors));

  // Negative checks: invalid enum value and dynamic binding on allowBinding: false enum reject
  const badEnum = store.processMessage({
    version: A2UI_PROTOCOL_VERSION,
    createSurface: {
      surfaceId: 'bad-enum',
      catalogId: FRESH_UI_A2UI_CATALOG_ID,
      components: [{ id: 'root', component: 'Badge', variant: 'bogus-tone', label: 'Bad' }],
    },
  });
  assertEquals(badEnum.ok, false);

  const badUnknown = store.processMessage({
    version: A2UI_PROTOCOL_VERSION,
    createSurface: {
      surfaceId: 'bad-unknown',
      catalogId: FRESH_UI_A2UI_CATALOG_ID,
      components: [{ id: 'root', component: 'NonExistentWidget' }],
    },
  });
  assertEquals(badUnknown.ok, false);
  assertEquals(FRESH_UI_A2UI_CATALOG.components['Badge']?.properties?.variant?.allowBinding, false);
});

Deno.test('freshUiComponents integrates cleanly with createA2uiMacroExpander and host-only visibility locking', async () => {
  const customBuilder = createFreshUiComponentBuilder<{ readonly title: string }>('Badge');
  assertEquals(customBuilder({ title: 'x' }).catalogId, FRESH_UI_A2UI_CATALOG_ID);
  assertThrows(
    () => createFreshUiComponentBuilder('bad name!'),
    Error,
    'UAX #31',
  );
  for (
    const interactiveName of [
      'Button',
      'IconButton',
      'ThemeToggle',
      'SidebarToggle',
      'DropdownMenu',
      'Tabs',
      'Accordion',
      'CitationChip',
    ]
  ) {
    assertEquals(
      FRESH_UI_A2UI_CATALOG.components[interactiveName]?.properties?.action?.kind,
      'action',
      `expected ${interactiveName}.action to be an A2UI action`,
    );
  }
  assertEquals(FRESH_UI_A2UI_CATALOG.components['Alert']?.properties?.action?.kind, 'child');
  assertEquals(FRESH_UI_A2UI_CATALOG.components['Badge']?.properties?.action, undefined);

  const IncidentPanel = defineA2uiMacro({
    name: 'IncidentPanel',
    params: macroParamsObject({
      incidentId: {
        '~standard': {
          version: 1,
          vendor: 'test',
          validate: (v) =>
            typeof v === 'string' && v.length > 0
              ? { value: v }
              : { issues: [{ message: 'Expected string' }] },
        },
      },
    }),
    expand: ({ incidentId }, ctx) => {
      ctx.setData(`/inc/${incidentId}/title`, `Private Incident ${incidentId}`);
      ctx.setData(`/inc/${incidentId}/severity`, 'SEV-1', { visibility: 'model-visible' });
      return freshUiComponents.card({
        variant: 'default',
        children: [
          freshUiComponents.badge({
            variant: 'destructive',
            emphasis: 'strong',
            label: dataPath(`/inc/${incidentId}/severity`),
          }),
          freshUiComponents.codeBlock({
            code: dataPath(`/inc/${incidentId}/title`),
            lang: 'txt',
          }),
        ],
      });
    },
  });

  const catalogs = composeA2uiCatalogs(BASIC_CATALOG_DEFINITION, FRESH_UI_A2UI_CATALOG);
  const expander = createA2uiMacroExpander({
    baseCatalogs: catalogs,
    macros: [IncidentPanel],
  });

  const expanded = await expander.expandMessages(
    [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: 'ops-fresh-ui',
          catalogId: A2UI_BASIC_CATALOG_ID,
          sendDataModel: true,
          components: [{ id: 'root', component: 'IncidentPanel', incidentId: 'inc-99' }],
        },
      },
    ],
    { principal: { id: 'alice' } },
  );

  assertEquals(expanded.visibilityManifests['ops-fresh-ui']?.sendDataModelLocked, true);
  const store = createA2uiSurfaceStore({ catalogs });
  const applied = store.processMessages(expanded.messages);
  assertEquals(applied.ok, true);
  assertEquals(store.getSurface('ops-fresh-ui')?.sendDataModel, false);
});
