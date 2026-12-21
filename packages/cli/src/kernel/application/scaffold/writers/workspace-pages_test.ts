import { JsrImportResolver } from '../../../../public/adapters/jsr-import-resolver.ts';
import { generateAppDenoJson } from '../../../adapters/templates/app/generate-app-deno-json.ts';
import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { renderTemplate } from '../../../adapters/scaffold/template-adapter.ts';
import { readTemplateAssetSync } from '../../../adapters/templates/template-asset.ts';
import { TEMPLATE_KEYS } from '../../../assets/manifest.ts';
import { createServiceAddCommand } from '../../../../public/features/services/add/add-service-command.ts';

import workspace from '../../../../../../../deno.json' with { type: 'json' };
import { assertReadyCapabilities } from '../../../../../e2e/src/application/gates/scaffold/probe-app-home.ts';

const variables = {
  name: 'acme',
  appName: 'portal',
  serviceName: 'team-members',
  modelName: 'TeamMember',
  hasService: 'false',
  serviceExampleHref: 'undefined',
  serviceExampleEntries: '',
  serviceResourceRouteAlias: '',
  serviceExampleRouteReference: 'routes.examples.$route',
};

Deno.test('#2566: home uses shared generated overview without fabricated CRUD or theme copy', () => {
  const home = readTemplateAssetSync(TEMPLATE_KEYS.appRoutesComponentsHomeView);
  const dashboard = readTemplateAssetSync(TEMPLATE_KEYS.appRoutesComponentsDashboardView);
  const navigation = readTemplateAssetSync(TEMPLATE_KEYS.appNavigation);
  assertStringIncludes(home, "from './dashboard-view.tsx'");
  assertStringIncludes(dashboard, 'data.totals.records.current');
  assertStringIncludes(dashboard, 'OverTime');
  assertStringIncludes(dashboard, 'Ranking');
  assertStringIncludes(dashboard, "name='label' value='value'");
  assertEquals(dashboard.includes('generatedPageCount()'), false);
  assertEquals(dashboard.includes('appTheme().label'), false);
  assertStringIncludes(navigation, 'walk(routePatterns)');
  assertStringIncludes(navigation, "import.meta.env.MODE !== 'development'");
  for (
    const phrase of ['NS One', 'maintainer scaffold', 'CRUD', 'Seeded operational rows', '612ms']
  ) {
    assertEquals(dashboard.includes(phrase), false, phrase);
  }
});

Deno.test('workspace templates render custom names and never leave template variables', () => {
  for (
    const key of [
      TEMPLATE_KEYS.appScaffoldContract,
      TEMPLATE_KEYS.appScaffoldCapabilities,
      TEMPLATE_KEYS.appScaffoldRecords,
      TEMPLATE_KEYS.appRecordsRoute,
      TEMPLATE_KEYS.appRecordRoute,
      TEMPLATE_KEYS.appSettingsRoute,
      TEMPLATE_KEYS.appSignInRoute,
      TEMPLATE_KEYS.appWorkspaceCommands,
      TEMPLATE_KEYS.appSettingsForm,
      TEMPLATE_KEYS.appRoutesExamplesIndex,
    ]
  ) {
    const output = renderTemplate(readTemplateAssetSync(key), variables);
    assertEquals(/\{\{\s*\w+/.test(output), false, key);
    assertEquals(output.includes('netscript plugin add'), false, key);
  }
  const contract = renderTemplate(
    readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldContract),
    variables,
  );
  assertStringIncludes(contract, 'netscript service add --name team-members --with-client');
  assertStringIncludes(contract, 'netscript plugin install auth --name auth');
  assertStringIncludes(contract, "'installed-unwired'");
});

Deno.test('no-service scaffold loader has no missing contract imports or static business records', () => {
  const loader = readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldRecords);
  assertEquals(loader.includes('/contracts'), false);
  assertStringIncludes(loader, 'readScaffoldCapabilities(');
  assertStringIncludes(loader, 'rows: []');
  const crud = readTemplateAssetSync(TEMPLATE_KEYS.appRoutesExamplesCrud);
  assertStringIncludes(crud, 'records: []');
  assertEquals(crud.includes('Acme Robotics'), false);
  for (const hasService of ['false', 'true']) {
    const serviceExampleHref = hasService === 'true'
      ? 'appRoutes.serviceExample.href()'
      : 'undefined';
    const route = renderTemplate(crud, { ...variables, hasService, serviceExampleHref });
    assertStringIncludes(
      route,
      `serviceHref: ${serviceExampleHref}`,
    );
    assertStringIncludes(route, 'recordsHref: appRoutes.records.href()');
  }
  const crudView = readTemplateAssetSync(TEMPLATE_KEYS.appRoutesExamplesComponentsCrudView);
  assertEquals(crudView.includes('/examples/'), false);
  assertStringIncludes(crudView, 'href={serviceHref}');
  assertStringIncludes(crudView, 'Open Records to connect a service.');
  const examples = renderTemplate(
    readTemplateAssetSync(TEMPLATE_KEYS.appRoutesExamplesIndex),
    variables,
  );
  assertStringIncludes(examples, 'canonicalHref: undefined');
  assertEquals(examples.includes('true ?'), false);
  assertEquals(examples.includes('false ?'), false);
  assertEquals(examples.includes('Placeholder'), false);
});

Deno.test('retains the existing runtime reference routes and home design links', () => {
  const dashboard = readTemplateAssetSync(TEMPLATE_KEYS.appRoutesComponentsDashboardView);
  assertStringIncludes(dashboard, 'appRoutes.design.href()');
  assertStringIncludes(dashboard, 'appRoutes.designComposition.href()');
  const order = readTemplateAssetSync(TEMPLATE_KEYS.appRoutesExamplesOrdersId);
  assertStringIncludes(order, 'data-order-id={id}');
  assertStringIncludes(order, 'href={selfHref}');
  const command = readTemplateAssetSync(TEMPLATE_KEYS.appWorkspaceCommands);
  assertStringIncludes(
    command,
    "import { CommandPalette } from '@app/components/ui/command-palette.tsx'",
  );
  assertStringIncludes(command, 'event.metaKey || event.ctrlKey');
});

Deno.test('service empty-state flags remain supported by the real command parser', () => {
  // Inspect command grammar without invoking filesystem/network dependencies.
  const command = createServiceAddCommand({
    addServiceDependencies: {} as Parameters<
      typeof createServiceAddCommand
    >[0]['addServiceDependencies'],
    resolveProjectRoot: () => Promise.resolve('.'),
  });
  assert(command.getOption('name'));
  assert(command.getOption('with-client'));
});

Deno.test('capability read contains missing/invalid configuration errors on the server', async () => {
  const root = await Deno.makeTempDir();
  const contract = renderTemplate(
    readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldContract),
    variables,
  );
  const contractUrl = `data:application/typescript,${encodeURIComponent(contract)}`;
  const source = renderTemplate(
    readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldCapabilities),
    variables,
  )
    .replace(
      "import { findWorkspaceRoot } from '@netscript/config';",
      `const findWorkspaceRoot = () => Promise.resolve(${JSON.stringify(root)});`,
    )
    .replace(
      "import { probeScaffoldPlugin } from './scaffold-plugin-capabilities.ts';",
      "const probeScaffoldPlugin = async () => ({state: 'ready' as const, description: 'ready'});",
    )
    .replace("'./scaffold-contract.ts'", JSON.stringify(contractUrl))
    .replace("'zod'", JSON.stringify(import.meta.resolve('zod')));
  const module = await import(`data:application/typescript,${encodeURIComponent(source)}`);
  const originalError = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    for (
      const contents of [undefined, '{invalid-secret-content', '{"NetScript":{"Services":42}}']
    ) {
      if (contents !== undefined) await Deno.writeTextFile(`${root}/appsettings.json`, contents);
      const capabilities = await module.readScaffoldCapabilities();
      assertEquals(capabilities.map((entry: { id: string }) => entry.id), [
        'service',
        'auth',
        'workers',
        'streams',
        'ai',
      ]);
      for (const capability of capabilities) {
        assertEquals(capability.state, 'unavailable');
        assertEquals(capability.command, undefined);
      }
      assertEquals(JSON.stringify(capabilities).includes(root), false);
      assertEquals(JSON.stringify(capabilities).includes('invalid-secret-content'), false);
    }
    assertEquals(errors.length, 3);
  } finally {
    console.error = originalError;
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('scaffold worker reader and official plugin share the release-pinned contract version', async () => {
  const core = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../../../../plugin-workers-core/deno.json', import.meta.url),
    ),
  );
  const plugin = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../../../../../plugins/workers/scaffold.plugin.json', import.meta.url),
    ),
  );
  const app = JSON.parse(
    generateAppDenoJson({
      projectName: 'fixture',
      appName: 'portal',
      importMode: 'jsr',
      jsrResolver: new JsrImportResolver(),
    }),
  );
  assertEquals(core.version, plugin.version);
  assertEquals(
    app.imports[`${core.name}/contracts/v1`],
    `jsr:${core.name}@${core.version}/contracts/v1`,
  );
});

async function dashboardFixture() {
  const preact = `npm:preact@${workspace.catalog.preact}`;
  const { h } = await import(preact);
  const { renderToString } = await import(
    `npm:preact-render-to-string@${workspace.catalog['preact-render-to-string']}`
  );
  const contract = `data:application/typescript,${
    encodeURIComponent(
      renderTemplate(readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldContract), variables),
    )
  }`;
  const projections = 'data:application/typescript,' + encodeURIComponent(
    readTemplateAssetSync(TEMPLATE_KEYS.appScaffoldProjections).replace(
      "'./scaffold-contract.ts'",
      JSON.stringify(contract),
    ),
  );
  // Keep the record projection, charts and capability panels. Stub unrelated controls and routes.
  const source = renderTemplate(
    readTemplateAssetSync(TEMPLATE_KEYS.appRoutesComponentsDashboardView),
    variables,
  )
    .replace(
      /^import .* from '@app\/components\/ui\/mod.ts';/m,
      `
      const Box = ({children}: {children?: ComponentChildren}) => <div>{children}</div>;
      const Badge = Box, Button = Box, Progress = Box;
      const PageHeader = Object.assign(Box, {Layout: Box, Main: Box, Intro: Box, Actions: Box});
      const StatsGrid = Object.assign(Box, {Card: Box});
    `,
    )
    .replace("'@app/lib/scaffold-contract.ts'", JSON.stringify(contract))
    .replace(
      "import { appRoutes } from '@app/router.ts';",
      `
      const route = {href: () => '/'};
      const appRoutes = {record: route, records: route, dashboard: route, health: route, serviceExample: route};
    `,
    )
    .replace(
      "import { CapabilityEmpty } from './capability-empty.tsx';",
      'const CapabilityEmpty = () => null;',
    )
    .replace("import { RecordTable } from './record-table.tsx';", 'const RecordTable = () => null;')
    .replace("'@app/lib/scaffold-projections.ts'", JSON.stringify(projections))
    .replace(
      "import { developmentReferencesAvailable } from '@app/navigation.ts';",
      'const developmentReferencesAvailable = () => false;',
    );
  const module = await import(
    'data:text/tsx,' + encodeURIComponent(
      `/** @jsx h */
/** @jsxFrag Fragment */
import {h, Fragment, type ComponentChildren} from ${JSON.stringify(preact)};
${source}`,
    )
  );
  const { projectScaffoldOverview } = await import(projections);
  return {
    projectScaffoldOverview,
    render: (props: Record<string, unknown>) => renderToString(h(module.default, props)),
  };
}

Deno.test('dashboard charts show weekly counts and neutral statuses, including an empty result', async () => {
  const { projectScaffoldOverview, render } = await dashboardFixture();
  const now = new Date('2026-11-01T12:00:00Z');
  const dashboard = (statuses: ('active' | 'archived')[]) => {
    const records = {
      state: statuses.length ? 'ready' : 'empty',
      message: '',
      rows: statuses.map((status, index) => ({
        id: String(index),
        name: 'Record ' + index,
        createdAt: now.toISOString(),
        status,
        fields: [],
      })),
    };
    return render({
      records,
      overview: projectScaffoldOverview(records, { now }),
      capabilities: [],
      locale: 'en-US',
    });
  };
  const html = dashboard(['active', 'archived', 'active']);
  assertStringIncludes(html, 'data-chart="axes"');
  const weekly = html.match(/data-chart="axes".*?<tbody>(.*?)<\/tbody>/s)?.[1] ?? '';
  const values = Array.from(
    weekly.matchAll(/<td>(.*?)<\/td>/gs),
    ([, cell]) => cell.replace(/<[^>]*>/g, ''),
  );
  assertEquals(values, ['0', '0', '0', '0', '3']);
  const ranking = (page: string) => page.match(/data-chart="ranking".*?<\/figure>/s)?.[0] ?? '';
  const rows = Array.from(
    ranking(html).matchAll(/<li\b[^>]*>(.*?)<\/li>/gs),
    ([, row]) => row.replace(/<[^>]*>/g, ' ').trim().replace(/\s+/g, ' '),
  );
  assertEquals(rows, ['Active 2', 'Archived 1']);
  assertStringIncludes(ranking(dashboard(['archived'])), 'data-tone="quiet"');
  const empty = dashboard([]);
  assertStringIncludes(ranking(empty), 'data-status="empty"');
  assertEquals(empty.match(/Create your first record to see its status here\./g)?.length, 1);
});

Deno.test('populated overview exposes actual capability readiness to the runtime probe', async () => {
  const { render: dashboard } = await dashboardFixture();
  const render = (workers: string, streams: string) =>
    dashboard({
      records: { state: 'empty', rows: [] },
      overview: { state: 'absent', message: 'No service' },
      capabilities: [
        {
          id: 'workers',
          state: workers,
          items: [{ label: 'Actual job', detail: 'Processing', state: 'running', progress: 37 }],
        },
        {
          id: 'streams',
          state: streams,
          description: 'Latest record events read so far; catching up with stream history.',
          items: [{ label: 'Actual event', detail: 'Job started', state: 'running' }],
        },
      ],
    });
  const html = render('ready', 'ready');
  assertStringIncludes(html, 'Actual job');
  assertStringIncludes(html, 'Actual event');
  assertStringIncludes(html, 'Latest record events read so far; catching up with stream history.');
  assertReadyCapabilities(html, ['workers', 'streams']);
  for (const state of ['absent', 'installed-unwired', 'empty', 'unavailable', 'unauthorized']) {
    assertThrows(() => assertReadyCapabilities(render(state, 'ready'), ['workers', 'streams']));
    assertThrows(() => assertReadyCapabilities(render('ready', state), ['workers', 'streams']));
  }
});

Deno.test('Assistant imports Message without loading the code highlighter in every dashboard', () => {
  const barrel = readTemplateAssetSync(TEMPLATE_KEYS.appComponentsUiMod);
  const turn = readTemplateAssetSync(TEMPLATE_KEYS.assistantTurn);
  assert(!barrel.includes('message.tsx'));
  assertStringIncludes(turn, "import { Message } from '@app/components/message.tsx'");
});

Deno.test('created messages draw chart blocks with the package and accept a custom renderer', async () => {
  const preact = `npm:preact@${workspace.catalog.preact}`;
  const { h } = await import(preact);
  const { renderToString } = await import(
    `npm:preact-render-to-string@${workspace.catalog['preact-render-to-string']}`
  );
  const message = new URL(
    '../../../../../../fresh-ui/registry/components/ui/message.tsx',
    import.meta.url,
  );
  const source = readTemplateAssetSync(TEMPLATE_KEYS.appMessage)
    .replace("'./ui/message.tsx'", JSON.stringify(message.href));
  const { Message } = await import(
    'data:text/tsx,' + encodeURIComponent(
      `/** @jsx h */\nimport { h } from ${JSON.stringify(preact)};\n${source}`,
    )
  );
  const row = { label: 'Basel', value: 42 };
  const props = {
    message: {
      author: { name: 'Assistant' },
      role: 'assistant',
      blocks: [
        { type: 'chart', title: 'Orders', data: [row] },
        { type: 'chart', title: 'Deliveries', variant: 'column', data: [row] },
      ],
    },
  };
  const html = renderToString(h(Message, props));
  assertStringIncludes(html, 'data-chart="ranking"');
  assertStringIncludes(html, 'data-chart="axes"');
  assertStringIncludes(html, 'data-form="bars"');
  assertStringIncludes(html, 'Basel');
  assertStringIncludes(
    renderToString(h(Message, { ...props, chart: undefined })),
    'data-chart="ranking"',
  );
  const custom = renderToString(h(Message, { ...props, chart: () => h('strong', {}, 'Custom') }));
  assertEquals(custom.match(/<strong>Custom<\/strong>/g)?.length, 2);
});
