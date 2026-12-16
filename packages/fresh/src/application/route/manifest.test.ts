import { resolve } from '@std/path';
import {
  discoverNetScriptRoutes,
  isRouteManifestRelevantPath,
  isRouteManifestWatchPath,
  renderNetScriptRouteManifest,
  renderNetScriptRoutesModule,
  resolveNetScriptRouteManifestOptions,
  writeNetScriptPageModuleBindingsSync,
  writeNetScriptRouteManifestSync,
} from './manifest.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test('discoverNetScriptRoutes infers Fresh patterns, keys, and sidecar imports', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/(dashboard)/dashboard/framework/wi-09');
  Deno.mkdirSync(routeDir, { recursive: true });
  Deno.writeTextFileSync(
    resolve(routeDir, '[section].tsx'),
    'export default function Page() { return null; }',
  );
  Deno.writeTextFileSync(resolve(routeDir, '[section].route.ts'), 'export default {};');
  Deno.writeTextFileSync(
    resolve(appRoot, 'routes/index.tsx'),
    'export default function Home() { return null; }',
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  const routes = discoverNetScriptRoutes(options);
  const wi09Route = routes.find((route) => route.relativeRouteFilePath.endsWith('[section].tsx'));

  assert(wi09Route !== undefined, 'Expected WI-09 route to be discovered');
  assert(
    wi09Route.routePattern === '/dashboard/framework/wi-09/[section]',
    `Unexpected route pattern: ${wi09Route.routePattern}`,
  );
  assert(
    wi09Route.routeKeyPath.join('.') === 'dashboard.framework.wi09.$section.$route',
    `Unexpected route key path: ${wi09Route.routeKeyPath.join('.')}`,
  );
  assert(
    wi09Route.routeContractImportPath ===
      '../routes/(dashboard)/dashboard/framework/wi-09/[section].route.ts',
    `Unexpected route contract import path: ${wi09Route.routeContractImportPath}`,
  );
});

Deno.test('discoverNetScriptRoutes only binds route contracts from sibling sidecars', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/(dashboard)/dashboard/framework/wi-09');
  Deno.mkdirSync(routeDir, { recursive: true });
  Deno.writeTextFileSync(
    resolve(routeDir, '[section].tsx'),
    [
      "import { definePage } from '@netscript/fresh';",
      "export default definePage().build('/dashboard/framework/wi-09/[section]');",
    ].join('\n'),
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  const routes = discoverNetScriptRoutes(options);
  const wi09Route = routes.find((route) => route.relativeRouteFilePath.endsWith('[section].tsx'));

  assert(wi09Route !== undefined, 'Expected WI-09 route to be discovered');
  assert(
    wi09Route.routeContractImportPath === undefined,
    `Did not expect a route contract import path: ${String(wi09Route.routeContractImportPath)}`,
  );
});

Deno.test('discoverNetScriptRoutes classifies inline .withRouteContract page modules as Form A', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/orders');
  Deno.mkdirSync(routeDir, { recursive: true });
  Deno.writeTextFileSync(
    resolve(routeDir, '[id].tsx'),
    [
      "import { z } from 'zod';",
      "import { definePage } from '@netscript/fresh';",
      'export const ordersDetailPage = definePage()',
      '  .withRouteContract({ pathSchema: z.object({ id: z.string().min(1) }) })',
      '  .build();',
    ].join('\n'),
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  const routes = discoverNetScriptRoutes(options);
  const ordersRoute = routes.find((route) => route.relativeRouteFilePath.endsWith('[id].tsx'));

  assert(ordersRoute !== undefined, 'Expected orders route to be discovered');
  assert(
    ordersRoute.pageModuleForm === 'inline',
    `Expected inline form, received: ${ordersRoute.pageModuleForm}`,
  );
  assert(
    ordersRoute.inlineContractBody === 'pathSchema: z.object({ id: z.string().min(1) })',
    `Unexpected extracted inline body: ${ordersRoute.inlineContractBody}`,
  );
  assert(
    ordersRoute.routeContractImportPath === undefined,
    'Did not expect a sidecar import for an inline (Form A) page',
  );
});

Deno.test('discoverNetScriptRoutes ignores .withRouteContract outside page modules (helper files)', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/orders');
  const helperDir = resolve(routeDir, '(_shared)');
  Deno.mkdirSync(helperDir, { recursive: true });
  // A non-page helper file that mentions .withRouteContract must not become a route.
  Deno.writeTextFileSync(
    resolve(helperDir, 'contract-helper.ts'),
    'export const sample = (b) => b.withRouteContract({ pathSchema: undefined });\n',
  );
  Deno.writeTextFileSync(
    resolve(routeDir, 'index.tsx'),
    "import { definePage } from '@netscript/fresh';\nexport const ordersPage = definePage().build();\n",
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  const routes = discoverNetScriptRoutes(options);

  assert(routes.length === 1, `Expected only the orders index page, received ${routes.length}`);
  assert(
    routes[0].relativeRouteFilePath.endsWith('orders/index.tsx'),
    `Unexpected discovered route: ${routes[0].relativeRouteFilePath}`,
  );
  assert(
    routes[0].pageModuleForm === 'default',
    `Expected the orders index page to be Form C (default): ${routes[0].pageModuleForm}`,
  );
});

Deno.test('discoverNetScriptRoutes errors when a page has both .withRoute and .withRouteContract', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/orders');
  Deno.mkdirSync(routeDir, { recursive: true });
  Deno.writeTextFileSync(
    resolve(routeDir, '[id].tsx'),
    [
      "import { routes } from '@app/.generated/routes.ts';",
      "import { definePage } from '@netscript/fresh';",
      'export const p = definePage()',
      '  .withRoute(routes.orders.$id.$route)',
      '  .withRouteContract({ pathSchema: undefined })',
      '  .build();',
    ].join('\n'),
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  let thrown: unknown;
  try {
    discoverNetScriptRoutes(options);
  } catch (error: unknown) {
    thrown = error;
  }
  assert(thrown instanceof Error, 'Expected a build error for the dual-binding page');
  assert(
    thrown.message.includes('.withRoute and .withRouteContract'),
    `Unexpected error message: ${(thrown as Error).message}`,
  );
});

Deno.test('discoverNetScriptRoutes preserves key semantics for grouped, nested, catch-all, and optional catch-all routes', () => {
  const appRoot = Deno.makeTempDirSync();

  Deno.mkdirSync(resolve(appRoot, 'routes/(dashboard)/(tenant)/dashboard/[company]/users/[id]'), {
    recursive: true,
  });
  Deno.mkdirSync(resolve(appRoot, 'routes/dashboard'), { recursive: true });
  Deno.mkdirSync(resolve(appRoot, 'routes/docs'), { recursive: true });

  Deno.writeTextFileSync(
    resolve(appRoot, 'routes/(dashboard)/(tenant)/dashboard/[company]/users/[id]/edit.tsx'),
    'export default function Page() { return null; }',
  );
  Deno.writeTextFileSync(
    resolve(appRoot, 'routes/dashboard/[...admin].tsx'),
    'export default function AdminCatchAll() { return null; }',
  );
  Deno.writeTextFileSync(
    resolve(appRoot, 'routes/docs/[[...slug]].tsx'),
    'export default function DocsCatchAll() { return null; }',
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  const routes = discoverNetScriptRoutes(options);

  const editRoute = routes.find((route) =>
    route.relativeRouteFilePath.endsWith('[company]/users/[id]/edit.tsx')
  );
  const catchAllRoute = routes.find((route) =>
    route.relativeRouteFilePath.endsWith('dashboard/[...admin].tsx')
  );
  const optionalCatchAllRoute = routes.find((route) =>
    route.relativeRouteFilePath.endsWith('docs/[[...slug]].tsx')
  );

  assert(editRoute !== undefined, 'Expected grouped edit route to be discovered');
  assert(
    editRoute.routePattern === '/dashboard/[company]/users/[id]/edit',
    `Unexpected grouped route pattern: ${editRoute.routePattern}`,
  );
  assert(
    editRoute.routeKeyPath.join('.') === 'dashboard.$company.users.$id.edit.$route',
    `Unexpected grouped route key path: ${editRoute.routeKeyPath.join('.')}`,
  );

  assert(catchAllRoute !== undefined, 'Expected catch-all route to be discovered');
  assert(
    catchAllRoute.routePattern === '/dashboard/[...admin]',
    `Unexpected catch-all route pattern: ${catchAllRoute.routePattern}`,
  );
  assert(
    catchAllRoute.routeKeyPath.join('.') === 'dashboard.$adminAll.$route',
    `Unexpected catch-all route key path: ${catchAllRoute.routeKeyPath.join('.')}`,
  );

  assert(optionalCatchAllRoute !== undefined, 'Expected optional catch-all route to be discovered');
  assert(
    optionalCatchAllRoute.routePattern === '/docs/[[...slug]]',
    `Unexpected optional catch-all route pattern: ${optionalCatchAllRoute.routePattern}`,
  );
  assert(
    optionalCatchAllRoute.routeKeyPath.join('.') === 'docs.$slugOptional.$route',
    `Unexpected optional catch-all route key path: ${optionalCatchAllRoute.routeKeyPath.join('.')}`,
  );
});

Deno.test('discoverNetScriptRoutes skips helper dirs, underscore files, and dynamic side-files', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/(dashboard)/dashboard/framework/wi-09');
  const helperComponentsDir = resolve(routeDir, '(_components)');
  const helperIslandsDir = resolve(routeDir, '(_islands)');

  Deno.mkdirSync(helperComponentsDir, { recursive: true });
  Deno.mkdirSync(helperIslandsDir, { recursive: true });
  Deno.writeTextFileSync(
    resolve(routeDir, '[section].tsx'),
    'export default function Page() { return null; }',
  );
  Deno.writeTextFileSync(resolve(routeDir, '[section].route.ts'), 'export default {};');
  Deno.writeTextFileSync(resolve(routeDir, '[section].contract.ts'), 'export const contract = {};');
  Deno.writeTextFileSync(
    resolve(routeDir, '_helper.tsx'),
    'export default function Helper() { return null; }',
  );
  Deno.writeTextFileSync(
    resolve(helperComponentsDir, 'widget.tsx'),
    'export default function Widget() { return null; }',
  );
  Deno.writeTextFileSync(
    resolve(helperIslandsDir, 'counter.tsx'),
    'export default function Counter() { return null; }',
  );
  Deno.writeTextFileSync(
    resolve(appRoot, 'routes/index.tsx'),
    'export default function Home() { return null; }',
  );

  const options = resolveNetScriptRouteManifestOptions(appRoot, {});
  const routes = discoverNetScriptRoutes(options);
  const routePaths = routes.map((route) => route.relativeRouteFilePath).sort();

  assert(
    routePaths.length === 2,
    `Expected only home + WI-09 page routes, received: ${routePaths.join(', ')}`,
  );
  assert(
    routePaths.includes('(dashboard)/dashboard/framework/wi-09/[section].tsx'),
    'Expected real WI-09 route',
  );
  assert(
    !routePaths.some((path) => path.endsWith('[section].contract.ts')),
    'Did not expect .contract helper route',
  );
  assert(
    !routePaths.some((path) => path.endsWith('_helper.tsx')),
    'Did not expect underscore helper route',
  );
  assert(
    !routePaths.some((path) => path.includes('(_components)') || path.includes('(_islands)')),
    'Did not expect route-scoped helper directory files to become routes',
  );
  assert(
    !isRouteManifestRelevantPath(resolve(routeDir, '[section].contract.ts'), options),
    'Did not expect .contract helper file to trigger manifest regeneration',
  );
  assert(
    !isRouteManifestRelevantPath(resolve(helperComponentsDir, 'widget.tsx'), options),
    'Did not expect route-scoped helper component to trigger manifest regeneration',
  );
  assert(
    !isRouteManifestRelevantPath(resolve(helperIslandsDir, 'counter.tsx'), options),
    'Did not expect route-scoped helper island to trigger manifest regeneration',
  );
  assert(
    isRouteManifestRelevantPath(resolve(routeDir, '[section].tsx'), options),
    'Expected real route module to remain relevant',
  );
  assert(
    isRouteManifestWatchPath(resolve(routeDir, '(_shared)/constants.ts'), options),
    'Expected helper TypeScript files under routes/ to trigger a manifest resync during watch',
  );
});

Deno.test('renderNetScriptRouteManifest renders the pure routePatterns tree', () => {
  const source = renderNetScriptRouteManifest([
    {
      routeFilePath:
        'C:/repo/apps/playground/routes/(dashboard)/dashboard/framework/wi-09/[section].tsx',
      relativeRouteFilePath: '(dashboard)/dashboard/framework/wi-09/[section].tsx',
      routePattern: '/dashboard/framework/wi-09/[section]',
      routeKeyPath: ['dashboard', 'framework', 'wi09', '$section', '$route'],
      routeContractImportPath: '../routes/(dashboard)/dashboard/framework/wi-09/[section].route.ts',
    },
  ]);

  assert(
    source.includes('$route: "/dashboard/framework/wi-09/[section]"'),
    'Expected route pattern leaf',
  );
  assert(
    !source.includes('bindRoutePattern('),
    'Did not expect typed route bindings in manifest.ts',
  );
});

Deno.test('renderNetScriptRoutesModule renders routes bindings backed by manifest.ts', () => {
  const source = renderNetScriptRoutesModule([
    {
      routeFilePath:
        'C:/repo/apps/playground/routes/(dashboard)/dashboard/framework/wi-09/[section].tsx',
      relativeRouteFilePath: '(dashboard)/dashboard/framework/wi-09/[section].tsx',
      routePattern: '/dashboard/framework/wi-09/[section]',
      routeKeyPath: ['dashboard', 'framework', 'wi09', '$section', '$route'],
      routeContractImportPath: '../routes/(dashboard)/dashboard/framework/wi-09/[section].route.ts',
    },
  ]);

  assert(
    source.includes(
      "import { createRouteReference, bindRoutePattern } from '@netscript/fresh/route';",
    ),
    'Expected routes helper imports',
  );
  assert(
    source.includes("import { routePatterns } from './manifest.ts';"),
    'Expected manifest.ts import for route patterns',
  );
  assert(
    source.includes('routePatterns.dashboard.framework.wi09.$section.$route'),
    'Expected nested route pattern access',
  );
  assert(source.includes('export const routes = {'), 'Expected routes export');
});

Deno.test('writeNetScriptRouteManifestSync writes sibling manifest.ts and routes.ts outputs', () => {
  const appRoot = Deno.makeTempDirSync();
  const routeDir = resolve(appRoot, 'routes/(dashboard)/dashboard/framework/wi-09');

  Deno.mkdirSync(routeDir, { recursive: true });
  Deno.writeTextFileSync(
    resolve(routeDir, '[section].tsx'),
    'export default function Page() { return null; }',
  );
  Deno.writeTextFileSync(resolve(routeDir, '[section].route.ts'), 'export default {};');

  const result = writeNetScriptRouteManifestSync(resolveNetScriptRouteManifestOptions(appRoot, {}));
  const manifestSource = Deno.readTextFileSync(result.manifestOutputPath);
  const routesSource = Deno.readTextFileSync(result.routesOutputPath);

  assert(result.changed, 'Expected first manifest write to report a change');
  assert(result.manifestChanged, 'Expected manifest.ts to be written');
  assert(result.routesChanged, 'Expected routes.ts to be written');
  assert(
    manifestSource.includes('export const routePatterns = {'),
    'Expected manifest.ts routePatterns export',
  );
  assert(
    routesSource.includes("import { routePatterns } from './manifest.ts';"),
    'Expected routes.ts to consume manifest.ts',
  );
  assert(
    routesSource.includes(
      'bindRoutePattern(routeContract0, routePatterns.dashboard.framework.wi09.$section.$route,',
    ),
    'Expected routes.ts to bind sidecar route contracts directly',
  );
  assert(
    routesSource.includes('export const routes = {'),
    'Expected routes.ts routes export',
  );
});

Deno.test('page binding disk pass preserves authored bindings and still binds unbound pages', () => {
  const appRoot = Deno.makeTempDirSync({ prefix: 'netscript-authored-binding-' });
  try {
    const routesDir = resolve(appRoot, 'routes');
    Deno.mkdirSync(routesDir);
    const pagePath = resolve(routesDir, 'index.tsx');
    const source = [
      "import { appRoutes } from '@app/router.ts';",
      "import { definePage } from '@app/utils.ts';",
      'export const homePage = definePage().withRoute(appRoutes.home).build();',
    ].join('\n');
    Deno.writeTextFileSync(pagePath, source);
    const unboundPath = resolve(routesDir, 'about.tsx');
    Deno.writeTextFileSync(unboundPath, 'export const aboutPage = definePage().build();');
    const options = resolveNetScriptRouteManifestOptions(appRoot, {});
    const bindings = {
      manifestImportSpecifier: '@app/.generated/manifest.ts',
      routesImportSpecifier: '@app/.generated/routes.ts',
    };
    const first = writeNetScriptPageModuleBindingsSync(options, bindings);
    assert(first.rewrittenCount === 1, 'Expected only the unbound page rewritten');
    assert(Deno.readTextFileSync(pagePath) === source, 'Expected authored source unchanged');
    assert(
      Deno.readTextFileSync(unboundPath).includes('.withRoute(routes.about.$route)'),
      'Expected automatic binding on the unbound page',
    );
    const second = writeNetScriptPageModuleBindingsSync(options, bindings);
    assert(!second.changed && second.rewrittenCount === 0, 'Expected stable repeated disk pass');
    assert(Deno.readTextFileSync(pagePath) === source, 'Expected stable authored page');
  } finally {
    Deno.removeSync(appRoot, { recursive: true });
  }
});

Deno.test('route discovery, binding and watchers skip generated directories at every depth', () => {
  const root = Deno.makeTempDirSync();
  try {
    const options = resolveNetScriptRouteManifestOptions(root, {});
    for (const dir of ['.output', 'nested/.output', '_fresh', 'nested/_fresh', '.output-preview']) {
      const page = resolve(options.routesDir, dir, 'page.tsx');
      Deno.mkdirSync(resolve(options.routesDir, dir), { recursive: true });
      Deno.writeTextFileSync(page, 'export default definePage().build();');
      const authored = dir === '.output-preview';
      for (const file of [page, page.replace('.tsx', '.route.ts')]) {
        assert(isRouteManifestRelevantPath(file, options) === authored, file);
        assert(isRouteManifestWatchPath(file, options) === authored, file);
      }
    }
    const routes = discoverNetScriptRoutes(options);
    assert(
      routes.length === 1 && routes[0].routePattern === '/.output-preview/page',
      'Only the authored route belongs in the manifest',
    );
    writeNetScriptPageModuleBindingsSync(options, {
      manifestImportSpecifier: './manifest.ts',
      routesImportSpecifier: './routes.ts',
    });
    for (const dir of ['.output', 'nested/.output', '_fresh', 'nested/_fresh']) {
      const page = resolve(options.routesDir, dir, 'page.tsx');
      assert(Deno.readTextFileSync(page) === 'export default definePage().build();', page);
    }
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});
