import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { MemoryFileSystemAdapter } from '../../../adapters/scaffold/memory-fs.ts';
import { DenoProcess } from '../../../adapters/runtime/process/deno-process.ts';
import { DenoGeneratedSourceFormatter } from '../../../adapters/runtime/process/deno-generated-source-formatter.ts';
import { readTemplateAsset } from '../../../adapters/templates/template-asset.ts';
import { TEMPLATE_KEYS } from '../../../assets/manifest.ts';
import { scaffoldUiIsland, scaffoldUiPage } from './web-scaffold.ts';
import { removeUiPage } from './remove-ui-page.ts';
import { toFileUrl } from '@std/path';
import workspace from '../../../../../../../deno.json' with { type: 'json' };
import {
  QUERY_RESULT_COMPONENTS,
  QUERY_RESULT_SUCCESS_RETURN,
  QUERY_RESULT_TEMPLATE,
  QUERY_STATE_TEMPLATE,
  uiBarrelImport,
} from './query-result-template.ts';

const APP_ROOT = '/workspace/shop/apps/dashboard';
const ROUTER_PATH = `${APP_ROOT}/router.ts`;
const NAVIGATION_PATH = `${APP_ROOT}/navigation.ts`;
/** The navigation module exactly as `netscript init` writes it. */
const NAVIGATION_SOURCE = await readTemplateAsset(TEMPLATE_KEYS.appNavigation);
const ROUTER_SOURCE = `import { createRouteReference } from '@netscript/fresh/route';
import { routes } from './routes.ts';

export const appRoutes = {
  home: routes.$route,
} as const;
`;

type PlannedFile = {
  readonly path: string;
  readonly content: string;
  readonly role?: string;
};

function queryModule(service = 'orders'): string {
  return `import { createQueryFactories } from '@netscript/sdk/query';
export const ${service}Name = '${service}';
export const ${service}Queries = createQueryFactories({
  service: { contract: ${service}Contract, client: ${service}Client },
}).service;
`;
}

const PERSISTENT_CONTRACT = `import { createCrudContract } from '@netscript/contracts/crud';
export const OrdersCrudContractV1 = createCrudContract({ resource: 'orders' });
`;
const MEMORY_CONTRACT = `export const OrdersListInputSchemaV1 = z.object({
  limit: z.number(),
  offset: z.number(),
});
`;

async function seedApp(
  fs: MemoryFileSystemAdapter,
  options: {
    readonly fallback?: boolean | string;
    readonly contract?: string;
  } = {},
): Promise<void> {
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);
  const exampleDir = typeof options.fallback === 'string' ? options.fallback : 'service';
  const queryPath = options.fallback
    ? `${APP_ROOT}/routes/examples/${exampleDir}/(_lib)/service-query.ts`
    : `${APP_ROOT}/lib/orders.ts`;
  await fs.writeFile(queryPath, queryModule());
  await fs.writeFile(
    '/workspace/shop/contracts/versions/v1/orders.contract.ts',
    options.contract ?? PERSISTENT_CONTRACT,
  );
}

async function seedClient(
  fs: MemoryFileSystemAdapter,
  fileName: string,
  service: string,
): Promise<void> {
  await fs.writeFile(`${APP_ROOT}/lib/${fileName}.ts`, queryModule(service));
  await fs.writeFile(
    `/workspace/shop/contracts/versions/v1/${service}.contract.ts`,
    `export const ${service}CrudContractV1 = createCrudContract({ resource: '${service}' });\n`,
  );
}

function plannedFiles(result: unknown): readonly PlannedFile[] {
  return (result as { readonly files: readonly PlannedFile[] }).files;
}

function assertDataScreenPlan(files: readonly PlannedFile[]): void {
  assertEquals(
    files.map((file) => file.role).sort(),
    ['island', 'page', 'query-loader', 'route-registration'],
  );
  const source = files.map((file) => file.content).join('\n');
  for (
    const fragment of [
      "from '@app/router.ts'",
      '.withRoute(appRoutes[',
      'createNetScriptQueryClient',
      '.list.queryOptions(input)',
      '.list.clientKey(props.input)',
      'fetchQuery',
      'QueryIsland',
      'useIslandQuery',
      'initialData: props.initialData',
      'initialDataUpdatedAt: props.cachedAt',
      'QueryResult value={data}',
      'data-query-result',
      "<div role='status' aria-busy='true' style='--ns-muted: var(--ns-border)'>",
      // #2410: phones get stacked placeholder cards below ResponsiveTable's 44rem breakpoint.
      "<div class='max-[44rem]:hidden'>",
      "<Skeleton variant='stats' cards={3} style='--ns-grid-min: 100%' />",
      // A failed server prefetch renders the page with the failure and a working retry.
      'prefetchFailed: true',
      'enabled: !props.prefetchFailed',
      'const waiting = pending || (!query.isError && !props.prefetchFailed);',
      // A failed prefetch never shows cached rows: only rows its own retry fetched.
      "import { useState } from 'preact/hooks';",
      "const data = props.prefetchFailed && retry !== 'settled' ? undefined : query.data;",
      "const pending = query.isFetching || retry === 'pending';",
      "void query.refetch().finally(() => setRetry('settled'));",
      "from '@app/components/ui/mod.ts';",
      // #2410: list, empty, loading and error states render Fresh UI primitives.
      '<ResponsiveTable',
      'ResponsiveTableColumn<Record<string, unknown>>[]',
      "<EmptyState heading='No records yet'",
      '<Badge variant={variant}>',
      "<Skeleton variant='table'",
      "<Alert\n      variant='destructive'",
      'onRetry={onRetry}',
      'retrying={pending}',
    ]
  ) {
    assertStringIncludes(source, fragment);
  }
  for (
    const rawMarkup of ['<table', 'workspace-query-table', "class='ns-badge'", "<p role='alert'>"]
  ) {
    assertFalse(source.includes(rawMarkup), `generated data screen still emits ${rawMarkup}`);
  }
  assertFalse(source.includes('JSON.stringify(query.data'));
  assertFalse(source.includes('useSignal(0)'));
  assertFalse(source.includes('queryLoaders = {}'));
  const island = files.find((file) => file.role === 'island');
  assert(island);
  assertStringIncludes(island.content, QUERY_RESULT_TEMPLATE.trim());
  assertStringIncludes(island.content, QUERY_STATE_TEMPLATE.trim());
  assertStringIncludes(
    island.content,
    QUERY_RESULT_SUCCESS_RETURN.replace('value={query.data}', 'value={data}'),
  );
  assertEquals([...island.content.matchAll(/\bfunction QueryResult\(/g)].length, 1);
}

Deno.test('page --island auto-discovers its single client without a selector', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);

  const result = await scaffoldUiPage(
    { projectRoot: APP_ROOT, path: 'admin/status', island: true },
    fs,
  );
  const files = plannedFiles(result);
  assertEquals(files.length, 4);
  assertDataScreenPlan(files);
  assertEquals(
    files.map((file) => file.path).sort(),
    [
      ROUTER_PATH,
      `${APP_ROOT}/routes/admin/status/(_islands)/StatusIsland.tsx`,
      `${APP_ROOT}/routes/admin/status/(_shared)/query-loaders.ts`,
      `${APP_ROOT}/routes/admin/status/index.tsx`,
    ].sort(),
  );
  assertStringIncludes(
    await fs.readFile(ROUTER_PATH),
    "'admin.status': createRouteReference",
  );
  // Regression: a runtime scaffold.runtime run against a real project caught the emitted
  // `return <QueryIsland>...</QueryIsland>;` as a single line the generated project's own
  // `deno fmt --check` then rejected. The template must always emit the multi-line JSX form
  // deno fmt itself produces, independent of component name length.
  assertStringIncludes(
    await fs.readFile(`${APP_ROOT}/routes/admin/status/(_islands)/StatusIsland.tsx`),
    '  return (\n    <QueryIsland>\n      <StatusData {...props} />\n    </QueryIsland>\n  );',
  );
});

Deno.test('--client selects by declared service identity for pages and islands', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await seedClient(fs, 'not-the-service-name', 'payments');

  const page = await scaffoldUiPage(
    {
      projectRoot: APP_ROOT,
      path: 'payments',
      island: true,
      client: 'payments',
      dryRun: true,
    },
    fs,
  );
  const island = await scaffoldUiIsland(
    {
      projectRoot: APP_ROOT,
      name: 'payments-panel',
      query: true,
      client: 'payments',
      dryRun: true,
    },
    fs,
  );
  const source = [...plannedFiles(page), ...plannedFiles(island)]
    .map((file) => file.content)
    .join('\n');

  assertStringIncludes(source, 'paymentsQueries');
  assertStringIncludes(source, 'not-the-service-name.ts');
  assertFalse(source.includes('ordersQueries'));
});

Deno.test('--client reports an unmatched service separately and lists available services', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await seedClient(fs, 'payments', 'payments');
  const before = new Map(fs.getFiles());

  const error = await assertRejects(
    () =>
      scaffoldUiPage(
        {
          projectRoot: APP_ROOT,
          path: 'users',
          island: true,
          client: 'users',
        },
        fs,
      ),
    Error,
    "selected client 'users' matches no query client",
  );
  assertStringIncludes(error.message, 'Available services: orders, payments.');
  assertStringIncludes(error.message, 'Use --client <service> to select one.');
  assertEquals(fs.getFiles(), before);
});

Deno.test('--client reports duplicate service identities separately', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await fs.writeFile(`${APP_ROOT}/lib/orders-copy.ts`, queryModule('orders'));
  const before = new Map(fs.getFiles());

  const error = await assertRejects(
    () =>
      scaffoldUiIsland(
        {
          projectRoot: APP_ROOT,
          name: 'orders-panel',
          query: true,
          client: 'orders',
        },
        fs,
      ),
    Error,
    "selected client 'orders' matches more than one query client",
  );
  assertStringIncludes(error.message, `${APP_ROOT}/lib/orders.ts`);
  assertStringIncludes(error.message, `${APP_ROOT}/lib/orders-copy.ts`);
  assertStringIncludes(error.message, "More than one candidate declares service 'orders'.");
  assertEquals(fs.getFiles(), before);
});

Deno.test('multiple clients without --client stay fail-closed and name the remedy', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await seedClient(fs, 'payments', 'payments');
  const before = new Map(fs.getFiles());

  const error = await assertRejects(
    () =>
      scaffoldUiPage(
        { projectRoot: APP_ROOT, path: 'orders', island: true },
        fs,
      ),
    Error,
    'multiple query clients are ambiguous',
  );
  assertStringIncludes(error.message, 'Available services: orders, payments.');
  assertStringIncludes(error.message, 'Use --client <service> to select one.');
  assertStringIncludes(error.message, 'Exactly one conventional generated client is required.');
  assertEquals(fs.getFiles(), before);
});

Deno.test('page --island dry-run plans the memory dialect through the init fallback without writes', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs, { fallback: true, contract: MEMORY_CONTRACT });
  const before = new Map(fs.getFiles());

  const result = await scaffoldUiPage(
    {
      projectRoot: APP_ROOT,
      path: 'activity',
      island: true,
      dryRun: true,
    } as Parameters<
      typeof scaffoldUiPage
    >[0],
    fs,
  );
  const files = plannedFiles(result);
  assertDataScreenPlan(files);
  const loader = files.find((file) => file.role === 'query-loader')?.content ??
    '';
  assertStringIncludes(loader, 'offset: 0');
  assertFalse(loader.includes('sortBy'));
  assertEquals(fs.getFiles(), before);
});

Deno.test("page --island discovers the example query client under its real service-named directory, not only the literal 'service' fallback", async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs, { fallback: 'users', contract: MEMORY_CONTRACT });

  const result = await scaffoldUiPage(
    {
      projectRoot: APP_ROOT,
      path: 'activity',
      island: true,
      dryRun: true,
    } as Parameters<typeof scaffoldUiPage>[0],
    fs,
  );
  assertDataScreenPlan(plannedFiles(result));
});

Deno.test('data-bound scaffold names the prerequisite and performs zero writes without a binding', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);
  const before = new Map(fs.getFiles());

  await assertRejects(
    () =>
      scaffoldUiPage(
        { projectRoot: APP_ROOT, path: 'orders', island: true },
        fs,
      ),
    Error,
    'netscript service add --name <service> --with-client',
  );
  assertEquals(fs.getFiles(), before);
});

Deno.test('target collision preflight rejects before writing any other planned file', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  const islandPath = `${APP_ROOT}/routes/orders/(_islands)/OrdersIsland.tsx`;
  await fs.writeFile(islandPath, '// owned island\n');
  const before = new Map(fs.getFiles());

  await assertRejects(
    () =>
      scaffoldUiPage(
        { projectRoot: APP_ROOT, path: 'orders', island: true },
        fs,
      ),
    Error,
    islandPath,
  );
  assertEquals(fs.getFiles(), before);
});

Deno.test('force replaces all generated targets after complete preflight', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  for (
    const path of [
      `${APP_ROOT}/routes/orders/index.tsx`,
      `${APP_ROOT}/routes/orders/(_islands)/OrdersIsland.tsx`,
      `${APP_ROOT}/routes/orders/(_shared)/query-loaders.ts`,
    ]
  ) {
    await fs.writeFile(path, '// stale generated target\n');
  }

  const result = await scaffoldUiPage(
    {
      projectRoot: APP_ROOT,
      path: 'orders',
      island: true,
      force: true,
    } as Parameters<
      typeof scaffoldUiPage
    >[0],
    fs,
  );
  assertDataScreenPlan(plannedFiles(result));
  assertFalse(
    (await fs.readFile(`${APP_ROOT}/routes/orders/index.tsx`)).includes(
      'stale',
    ),
  );
  assertStringIncludes(
    await fs.readFile(ROUTER_PATH),
    "'orders': createRouteReference",
  );
});

Deno.test('plain page uses appRoutes registration without requiring a query binding', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);

  const files = plannedFiles(
    await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'about/team' }, fs),
  );
  assertEquals(files.map((file) => file.role).sort(), [
    'page',
    'route-registration',
  ]);
  const page = await fs.readFile(`${APP_ROOT}/routes/about/team/index.tsx`);
  assertStringIncludes(page, "import { appRoutes } from '@app/router.ts';");
  assertStringIncludes(page, ".withRoute(appRoutes['about.team'])");
  assertFalse(page.includes('createRouteReference'));
});

Deno.test('standalone islands use the route-tree convention and query mode binds the list factory', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);

  await scaffoldUiIsland({ projectRoot: APP_ROOT, name: 'live-counter' }, fs);
  // #2410: the signal island renders the Button primitive, not a bare <button>.
  const counter = await fs.readFile(`${APP_ROOT}/routes/(_islands)/LiveCounter.tsx`);
  assertStringIncludes(counter, "import { Button } from '@app/components/ui/mod.ts';");
  assertStringIncludes(counter, "<Button type='button'");
  assertFalse(counter.includes('<button'));
  const queryResult = await scaffoldUiIsland(
    { projectRoot: APP_ROOT, name: 'query-panel', query: true },
    fs,
  );
  assert(await fs.exists(`${APP_ROOT}/routes/(_islands)/LiveCounter.tsx`));
  assertFalse(await fs.exists(`${APP_ROOT}/islands/LiveCounter.tsx`));
  assertEquals(plannedFiles(queryResult)[0].role, 'island');
  const queryIsland = await fs.readFile(
    `${APP_ROOT}/routes/(_islands)/QueryPanel.tsx`,
  );
  assertStringIncludes(queryIsland, 'useIslandQuery');
  assertStringIncludes(queryIsland, '.list.queryOptions(');
  assertStringIncludes(queryIsland, '.list.clientKey(');
  assertStringIncludes(queryIsland, QUERY_RESULT_TEMPLATE.trim());
  assertStringIncludes(queryIsland, QUERY_STATE_TEMPLATE.trim());
  assertStringIncludes(queryIsland, '<QueryLoading');
  assertStringIncludes(queryIsland, '<QueryFailure');
  assertStringIncludes(queryIsland, QUERY_RESULT_SUCCESS_RETURN);
  assertEquals([...queryIsland.matchAll(/\bfunction QueryResult\(/g)].length, 1);
  // Regression: a runtime scaffold.runtime run against a real project caught the emitted
  // `return <QueryIsland>...</QueryIsland>;` as a single line the generated project's own
  // `deno fmt --check` then rejected. The template must always emit the multi-line JSX form
  // deno fmt itself produces, independent of component name length.
  assertStringIncludes(
    queryIsland,
    '  return (\n    <QueryIsland>\n      <QueryPanelData />\n    </QueryIsland>\n  );',
  );
});

Deno.test('semantic golden rejects the old counter and empty-loader emission', () => {
  const oldFiles: PlannedFile[] = [
    {
      path: 'index.tsx',
      role: 'page',
      content: ".withLayer('orders', () => <div />, () => ({}))",
    },
    {
      path: 'OrdersIsland.tsx',
      role: 'island',
      content: 'const count = useSignal(0);',
    },
    {
      path: 'query-loaders.ts',
      role: 'query-loader',
      content: 'export const queryLoaders = {} as const;',
    },
    { path: 'router.ts', role: 'route-registration', content: ROUTER_SOURCE },
  ];
  assertThrows(() => assertDataScreenPlan(oldFiles), Error);
});

Deno.test('top-level pages are linked in the scaffold navigation and render inside the page rhythm', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);
  await fs.writeFile(NAVIGATION_PATH, NAVIGATION_SOURCE);

  const result = await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'data-screen' }, fs);

  assertEquals(result.files.map((file) => file.role).sort(), [
    'navigation-registration',
    'page',
    'route-registration',
  ]);
  const navigation = await fs.readFile(NAVIGATION_PATH);
  assertStringIncludes(
    navigation,
    "  { href: appRoutes.design.href(), label: 'Design', match: 'prefix', developmentOnly: true },\n" +
      "  { href: appRoutes['data-screen'].href(), label: 'Data Screen', match: 'prefix' },\n];",
  );
  const page = await fs.readFile(`${APP_ROOT}/routes/data-screen/index.tsx`);
  assertStringIncludes(page, "import { PageHeader } from '@app/components/ui/mod.ts';");
  assertStringIncludes(page, "<main class='ns-shell ns-section ns-stack ns-stack--lg'>");
  assertStringIncludes(page, '<h1>Data Screen</h1>');
  assertStringIncludes(page, '{slots.dataScreen()}');
  assertStringIncludes(page, ".withMeta(() => ({ title: 'Data Screen' }))");
  assert(result.nextSteps.some((step) => step.includes('routes/_layout.tsx')));
  const themeGuidance = result.nextSteps.find((step) =>
    step.includes('web-layer/how-to/theme-your-app')
  );
  assert(themeGuidance);
  assertStringIncludes(themeGuidance, 'netscript ui:apply --preset <id>');
  assertStringIncludes(themeGuidance, 'netscript tokens build');
  assertStringIncludes(themeGuidance, '"override": "tokens/semantic.tokens.json"');
  assertStringIncludes(themeGuidance, 'tokens.config.json');
  assertStringIncludes(themeGuidance, '`web-layer/how-to/theme-your-app`');
  assert(!result.nextSteps.some((step) => step.includes('Restyle app-wide through')));
});

Deno.test('nested pages stay out of the navigation unless --nav asks for a label', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);
  await fs.writeFile(NAVIGATION_PATH, NAVIGATION_SOURCE);

  const nested = await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'admin/users' }, fs);
  assertFalse(nested.files.some((file) => file.role === 'navigation-registration'));
  assertEquals(await fs.readFile(NAVIGATION_PATH), NAVIGATION_SOURCE);
  assert(nested.nextSteps.some((step) => step.includes("appRoutes['admin.users']")));

  await scaffoldUiPage(
    { projectRoot: APP_ROOT, path: 'admin/audit', nav: "Owner's audit" },
    fs,
  );
  assertStringIncludes(
    await fs.readFile(NAVIGATION_PATH),
    "  { href: appRoutes['admin.audit'].href(), label: 'Owner\\'s audit', match: 'prefix' },",
  );
});

Deno.test('--no-nav skips the link and re-running a linked page never duplicates it', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);
  await fs.writeFile(NAVIGATION_PATH, NAVIGATION_SOURCE);

  await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'login', nav: false }, fs);
  assertEquals(await fs.readFile(NAVIGATION_PATH), NAVIGATION_SOURCE);

  await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'notes' }, fs);
  await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'notes', force: true }, fs);
  const navigation = await fs.readFile(NAVIGATION_PATH);
  assertEquals(navigation.split("appRoutes['notes']").length - 1, 1);
});

Deno.test('apps without navigation.ts get guidance by default and a pre-write failure for --nav', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(ROUTER_PATH, ROUTER_SOURCE);

  const implicit = await scaffoldUiPage(
    { projectRoot: APP_ROOT, path: 'notes', dryRun: true },
    fs,
  );
  assertFalse(implicit.files.some((file) => file.role === 'navigation-registration'));
  assert(implicit.nextSteps.some((step) => step.includes('predates scaffold navigation')));

  const before = new Map(fs.getFiles());
  await assertRejects(
    () => scaffoldUiPage({ projectRoot: APP_ROOT, path: 'notes', nav: true }, fs),
    Error,
    "Cannot link 'notes' in the top bar",
  );
  assertEquals(fs.getFiles(), before);

  await fs.writeFile(NAVIGATION_PATH, 'export const appNavigation = [];\n');
  await assertRejects(
    () => scaffoldUiPage({ projectRoot: APP_ROOT, path: 'notes', nav: 'Notes' }, fs),
    Error,
    "no recognizable 'export const appNavigation' array",
  );
});

Deno.test('generated pages and navigation entries are already in deno fmt canonical form', async () => {
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  // #2410: 'customer-orders' is the shortest name whose CRUD list input and route registration
  // overflowed lineWidth 100; every role is pinned at every length, including the router entry,
  // the query loader and the island.
  const paths = [
    'notes',
    'data-screen',
    'customer-orders',
    'admin/customer-orders',
    'quarterly-operational-readiness-review-dashboard',
    'operations/quarterly-operational-readiness-review-dashboard-for-regional-teams',
  ];
  for (const path of paths) {
    for (const contract of [PERSISTENT_CONTRACT, MEMORY_CONTRACT]) {
      for (const island of [false, true]) {
        const fs = new MemoryFileSystemAdapter();
        await seedApp(fs, { contract });
        await fs.writeFile(NAVIGATION_PATH, NAVIGATION_SOURCE);
        const result = await scaffoldUiPage({ projectRoot: APP_ROOT, path, island }, fs, formatter);
        for (const file of result.files) {
          assertEquals(
            await formatter.formatContent(file.path, file.content),
            file.content,
            `${file.role} for '${path}' (island: ${island}) must survive deno fmt --check`,
          );
        }
      }
      const fs = new MemoryFileSystemAdapter();
      await seedApp(fs, { contract });
      for (const query of [false, true]) {
        const result = await scaffoldUiIsland(
          { projectRoot: APP_ROOT, name: path, query, dryRun: true },
          fs,
          formatter,
        );
        const [file] = result.files;
        assertEquals(
          await formatter.formatContent(file.path, file.content),
          file.content,
          `island '${path}' (query: ${query}) must survive deno fmt --check`,
        );
      }
    }
  }
});

Deno.test('long page names wrap the query-loader input the way deno fmt does', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'customer-orders', island: true }, fs);
  const loader = await fs.readFile(`${APP_ROOT}/routes/customer-orders/(_shared)/query-loaders.ts`);
  assertStringIncludes(
    loader,
    "export const customerOrdersListInput = {\n  limit: 20,\n  page: 1,\n  sortBy: 'id',\n  sortOrder: 'asc',\n} as const;\n",
  );
  assert(loader.split('\n').every((line) => line.length <= 100));
});

Deno.test('edited app and resource templates emit canonical generated source', async () => {
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  const templates = [
    'app/routes/_layout.tsx.template',
    'app/routes/(_components)/health-view.tsx.template',
    'resource-slice/(_islands)/ResourceIsland.tsx.template',
  ];
  const values: Readonly<Record<string, string>> = {
    queryResultImports: uiBarrelImport(QUERY_RESULT_COMPONENTS),
    queryResultReturn: QUERY_RESULT_SUCCESS_RETURN,
    queryResultTemplate: QUERY_RESULT_TEMPLATE.trim(),
    name: 'shop',
    appName: 'dashboard',
    resource: 'orders',
    resourcePascalCase: 'Orders',
    queryFactoryName: 'ordersQueries',
    queryFactory: 'ordersQueries.list',
    clientModuleSpecifier: '../(_lib)/orders.ts',
  };
  for (const template of templates) {
    const source = await Deno.readTextFile(new URL(`../../../assets/${template}`, import.meta.url));
    const rendered = source.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
      const value = values[name];
      if (value === undefined) throw new Error(`Missing template value: ${name}`);
      return value;
    });
    assertEquals(await formatter.formatContent('fixture.tsx', rendered), rendered, template);
  }
});

Deno.test('a 63-character final segment with an 86-character --route passes deno fmt --check', async () => {
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  const segment = 'quarterly-operational-readiness-review-dashboard-for-the-region';
  assertEquals(segment.length, 63);
  const route =
    'operations.regional-readiness-review-dashboard-for-every-team-and-quarter.overview.v12';
  assertEquals(route.length, 86);
  for (const contract of [PERSISTENT_CONTRACT, MEMORY_CONTRACT]) {
    for (const island of [false, true]) {
      const fs = new MemoryFileSystemAdapter();
      await seedApp(fs, { contract });
      await fs.writeFile(NAVIGATION_PATH, NAVIGATION_SOURCE);
      const path = `operations/${segment}`;
      await scaffoldUiPage(
        { projectRoot: APP_ROOT, path, route, island, nav: true },
        fs,
        formatter,
      );
      const written = [...fs.getFiles()].filter(([file]) =>
        file.startsWith(`${APP_ROOT}/routes/`) || file === ROUTER_PATH || file === NAVIGATION_PATH
      );
      assertEquals(written.length, island ? 5 : 3);
      for (const [file, content] of written) {
        assertEquals(await formatter.formatContent(file, content), content, `${file} (${island})`);
      }
      // The laid-out entries still read as the generator's own, so ui:remove page undoes them.
      const removed = await removeUiPage(
        { projectRoot: APP_ROOT, path },
        fs,
        () => Promise.resolve(),
        formatter,
      );
      assertEquals(removed.status, 'removed');
      assertEquals(await fs.readFile(ROUTER_PATH), ROUTER_SOURCE);
      assertEquals(await fs.readFile(NAVIGATION_PATH), NAVIGATION_SOURCE);
    }
  }
});

/** Every name a module imports or declares at top level, in source order. */
function moduleBindings(source: string): string[] {
  const names: string[] = [];
  for (const [, list] of source.matchAll(/^import (?:type )?\{([^}]*)\} from/gm)) {
    names.push(...list.split(',').map((name) => name.replace(/^\s*type\s+/, '').trim()));
  }
  for (const [, name] of source.matchAll(/^import (?:type )?(\w+) from/gm)) names.push(name);
  for (
    const [, name] of source.matchAll(
      /^(?:export )?(?:default )?(?:async )?(?:function|const|type|interface|class) (\w+)/gm,
    )
  ) names.push(name);
  return names.filter(Boolean);
}

Deno.test('generated components never shadow an import or helper of their module', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  const islands = [
    ['alert', true, 'AlertView'],
    ['query-result', true, 'QueryResultView'],
    ['button', false, 'ButtonView'],
    ['skeleton', true, 'SkeletonView'],
  ] as const;
  for (const [name, query, component] of islands) {
    const [file] = (await scaffoldUiIsland({ projectRoot: APP_ROOT, name, query }, fs)).files;
    // The public file name keeps the requested name; only the internal identifier moves.
    assert(file.path.endsWith(`/routes/(_islands)/${component.replace(/View$/, '')}.tsx`));
    assertStringIncludes(file.content, `export default function ${component}()`);
    const bindings = moduleBindings(file.content);
    assertEquals(bindings.length, new Set(bindings).size, `${name}: ${bindings.join(', ')}`);
  }
  for (
    const [path, island] of [['query', true], ['define', false], ['query-island', true]] as const
  ) {
    const result = await scaffoldUiPage({ projectRoot: APP_ROOT, path, island }, fs);
    for (const file of result.files.filter((planned) => planned.role !== 'route-registration')) {
      const bindings = moduleBindings(file.content);
      assertEquals(bindings.length, new Set(bindings).size, `${path} ${file.role}: ${bindings}`);
    }
  }
  const page = await fs.readFile(`${APP_ROOT}/routes/define/index.tsx`);
  assertStringIncludes(page, 'export const definePageView = definePage()');
  const island = await fs.readFile(`${APP_ROOT}/routes/query/(_islands)/QueryIsland.tsx`);
  assertStringIncludes(island, 'export default function QueryIslandView(props: Props)');
  assertStringIncludes(
    island,
    "import { QueryIsland, useIslandQuery } from '@netscript/fresh/query';",
  );
});

Deno.test('amounts use the unit the service contract declares and stay raw otherwise', async () => {
  const declared = `import { z } from 'zod';
export const OrderSchemaV1 = z.object({
  amount: z.number().int().min(-2147483648).max(2147483647).describe('Signed integer minor units'),
  currency: z.string().length(3),
});
export const OrdersCrudContractV1 = createCrudContract({ resource: 'orders' });
`;
  // The page island screens the rows a failed prefetch must not show, so it passes `data`.
  const cases = [
    [declared, " amountUnit='minor'"],
    [declared.replace('minor units', 'major units'), " amountUnit='major'"],
    [PERSISTENT_CONTRACT, ''],
    [
      `${PERSISTENT_CONTRACT}export const Totals = z.object({\n  amount: z.number(),\n  note: z.string().describe('minor units'),\n});\n`,
      '',
    ],
  ] as const;
  for (const [contract, unit] of cases) {
    const fs = new MemoryFileSystemAdapter();
    await seedApp(fs, { contract });
    await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'orders', island: true }, fs);
    await scaffoldUiIsland({ projectRoot: APP_ROOT, name: 'order-feed', query: true }, fs);
    for (
      const [path, value] of [
        [`${APP_ROOT}/routes/orders/(_islands)/OrdersIsland.tsx`, 'data'],
        [`${APP_ROOT}/routes/(_islands)/OrderFeed.tsx`, 'query.data'],
      ]
    ) {
      const source = await fs.readFile(path);
      assertStringIncludes(source, `<QueryResult value={${value}}${unit} />`);
      assertEquals([...source.matchAll(/<QueryResult value=\{(?:query\.)?data\}/g)].length, 1);
    }
  }
});

Deno.test('the query loader renders the page even when the server prefetch fails', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'orders', island: true }, fs);
  const generated = await fs.readFile(`${APP_ROOT}/routes/orders/(_shared)/query-loaders.ts`);
  const dir = await Deno.makeTempDir({ prefix: 'ui-loader-' });
  try {
    // Run the generated loader against a controllable client: only its imports are replaced.
    await Deno.writeTextFile(
      `${dir}/query-client.ts`,
      `export function createNetScriptQueryClient() {
  return { fetchQuery: (options: { queryFn: () => Promise<unknown> }) => options.queryFn() };
}
`,
    );
    await Deno.writeTextFile(
      `${dir}/orders.ts`,
      `export const state = { fail: true };
export const ordersQueries = {
  list: {
    queryOptions: (input: unknown) => ({
      queryKey: ['orders', 'list', input],
      queryFn: () => state.fail ? Promise.reject(new Error('service down')) : Promise.resolve([{ id: 1 }]),
    }),
  },
};
`,
    );
    const loader = generated
      .replace("'@netscript/sdk/query-client'", "'./query-client.ts'")
      .replace(/from '[^']*lib\/orders\.ts'/, "from './orders.ts'");
    await Deno.writeTextFile(`${dir}/query-loaders.ts`, loader);
    const module = await import(toFileUrl(`${dir}/query-loaders.ts`).href);
    const client = await import(toFileUrl(`${dir}/orders.ts`).href);
    const errors: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const failed = await module.loadOrdersData();
      assertEquals(failed.prefetchFailed, true);
      assertEquals(failed.initialData, undefined);
      assertEquals(failed.input, { limit: 20, page: 1, sortBy: 'id', sortOrder: 'asc' });
      assertEquals(errors.length, 1);
      client.state.fail = false;
      const loaded = await module.loadOrdersData();
      assertEquals(loaded.prefetchFailed, false);
      assertEquals(loaded.initialData, [{ id: 1 }]);
    } finally {
      console.error = original;
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('a failed prefetch never server-renders rows an earlier request left in the island cache', async () => {
  const fs = new MemoryFileSystemAdapter();
  await seedApp(fs);
  await scaffoldUiPage({ projectRoot: APP_ROOT, path: 'orders', island: true }, fs);
  const generated = await fs.readFile(`${APP_ROOT}/routes/orders/(_islands)/OrdersIsland.tsx`);
  const preact = `npm:preact@${workspace.catalog.preact}`;
  const fresh = new URL('../../../../../../fresh/src/application/', import.meta.url);
  const registry = new URL('../../../../../../fresh-ui/registry/components/ui/', import.meta.url);
  const dir = await Deno.makeTempDir({ prefix: 'ui-island-ssr-' });
  try {
    // Server-render the generated island with the real Fresh query surface and UI primitives;
    // only its module specifiers are replaced.
    const ui = [
      ['Alert', 'alert'],
      ['Badge', 'badge'],
      ['Button', 'button'],
      ['EmptyState', 'empty-state'],
      ['ResponsiveTable', 'responsive-table'],
      ['Skeleton', 'skeleton'],
    ].map(([name, file]) => `export { ${name} } from '${new URL(`${file}.tsx`, registry).href}';\n`)
      .join('');
    await Deno.writeTextFile(
      `${dir}/ui.ts`,
      `${ui}export type { ResponsiveTableColumn } from '${
        new URL('responsive-table.tsx', registry).href
      }';\n`,
    );
    await Deno.writeTextFile(
      `${dir}/orders.ts`,
      `export const ordersQueries = {
  list: {
    clientKey: (input: unknown) => ['orders', 'list', input],
    queryOptions: (input: unknown) => ({
      queryKey: ['orders', 'list', input],
      queryFn: () => Promise.reject(new Error('service down')),
    }),
  },
};
`,
    );
    await Deno.writeTextFile(
      `${dir}/query-loaders.ts`,
      'export function loadOrdersData() {\n  return Promise.resolve(undefined);\n}\n',
    );
    const island = generated
      .replace("from 'preact'", `from '${preact}'`)
      .replace("from 'preact/hooks'", `from '${preact}/hooks'`)
      .replace("'@netscript/fresh/builders'", `'${new URL('builders/mod.ts', fresh).href}'`)
      .replace("'@netscript/fresh/query'", `'${new URL('query/mod.ts', fresh).href}'`)
      .replace("'@app/components/ui/mod.ts'", "'./ui.ts'")
      .replace(/from '[^']*lib\/orders\.ts'/, "from './orders.ts'")
      .replace("'../(_shared)/query-loaders.ts'", "'./query-loaders.ts'");
    await Deno.writeTextFile(`${dir}/island.tsx`, `/** @jsxImportSource ${preact} */\n${island}`);
    const { default: OrdersIsland } = await import(toFileUrl(`${dir}/island.tsx`).href);
    const { h } = await import(preact);
    const { renderToString } = await import(
      `npm:preact-render-to-string@${workspace.catalog['preact-render-to-string']}`
    );
    const { resetIslandQueryClient } = await import(new URL('query/mod.ts', fresh).href);
    const input = { limit: 20, page: 1, sortBy: 'id', sortOrder: 'asc' };
    try {
      // Request 1 prefetched its rows; rendering it fills the process-wide island cache.
      const loaded = renderToString(h(OrdersIsland, {
        input,
        initialData: [{ reference: 'ORD-PRIOR-1', status: 'paid' }],
        cachedAt: Date.now(),
        prefetchFailed: false,
      }));
      assertStringIncludes(loaded, 'ORD-PRIOR-1');
      // Request 2 in the same process: its prefetch failed, so it must show the failure.
      const failed = renderToString(h(OrdersIsland, {
        input,
        initialData: undefined,
        cachedAt: Date.now(),
        prefetchFailed: true,
      }));
      assertStringIncludes(failed, 'role="alert"');
      assertStringIncludes(failed, 'Unable to load records.');
      assertStringIncludes(failed, 'Try again');
      assertFalse(failed.includes('ORD-PRIOR-1'));
      assertFalse(failed.includes('data-query-result'));
    } finally {
      resetIslandQueryClient();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
