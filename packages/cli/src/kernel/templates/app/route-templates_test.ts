/**
 * @module templates/app/route-templates_test
 */

import { describe, it } from 'jsr:@std/testing@^1/bdd';
import { assert, assertEquals, assertMatch, assertStringIncludes } from 'jsr:@std/assert@^1';
import { join, toFileUrl } from 'jsr:@std/path@^1';
import { writeFreshRouteManifestSync } from '../../adapters/scaffold/fresh-route-manifest.ts';
import { readTemplateAsset } from '../../adapters/templates/template-asset.ts';
import { DenoProcess } from '../../adapters/runtime/process/deno-process.ts';
import { renderExampleServiceResourceSlice } from '../../application/scaffold/writers/write-example-service-app-files.ts';
import { TEMPLATE_KEYS, TEMPLATE_MANIFEST } from '../../assets/manifest.ts';
import {
  appAppTemplate,
  appClientTemplate,
  appCrudExampleRouteTemplate,
  appCrudExampleViewTemplate,
  appDashboardRouteTemplate,
  appDashboardViewTemplate,
  appDesignComponentsRouteTemplate,
  appDesignComponentsViewTemplate,
  appDesignCompositionRouteTemplate,
  appDesignCompositionViewTemplate,
  appDesignCssTemplate,
  appDesignFloatingSurfaceDemoTemplate,
  appDesignFormControlsDemoTemplate,
  appDesignIndexRouteTemplate,
  appDesignLayoutTemplate,
  appDesignRegistryTemplate,
  appDesignTokenClipboardTemplate,
  appDesignTokensLibTemplate,
  appDesignTokensRouteTemplate,
  appDesignTokensViewTemplate,
  appExampleServiceQueryTemplate,
  appExamplesIndexRouteTemplate,
  appExamplesViewTemplate,
  appHealthRouteTemplate,
  appHealthSharedTemplate,
  appHealthViewTemplate,
  appHomeViewTemplate,
  appIndexRouteTemplate,
  appLayoutTemplate,
  appNavigationTemplate,
  appOrderExampleRouteTemplate,
  appRouterTemplate,
  appTelemetryExampleSharedTemplate,
  appUtilsTemplate,
  makeAdapter,
  resourceSliceTemplates,
  SAMPLE_APP_VARS,
  serviceContractTemplate,
  serviceV1RouterTemplate,
} from './app-template-test-support.ts';

function directAppRouteTargets(source: string): ReadonlyMap<string, string> {
  const start = source.indexOf('export const appRoutes = {');
  const end = source.indexOf('\n} as const;', start);
  assert(start >= 0 && end > start, 'rendered router must contain appRoutes');

  const targets = new Map<string, string>();
  const body = source.slice(start, end);
  for (
    const match of body.matchAll(/^[ ]{2}([A-Za-z][A-Za-z0-9]*): ([^,\n]+),$/gm)
  ) {
    targets.set(match[1], match[2]);
  }
  return targets;
}

function assertUniqueDirectAppRouteTargets(source: string): void {
  const owners = new Map<string, string>();
  for (const [key, target] of directAppRouteTargets(source)) {
    const owner = owners.get(target);
    assert(
      owner === undefined,
      `appRoutes.${key} duplicates appRoutes.${owner} target ${target}`,
    );
    owners.set(target, key);
  }
}

interface NavigationModule {
  readonly appNavigation: readonly { readonly href: string; readonly label: string }[];
  readonly isCurrentNavigation: (item: unknown, pathname: string) => boolean;
  readonly rendersAppChrome: (pathname: string) => boolean;
}

/** Import the navigation template against a stub router so its matching logic runs for real. */
async function importNavigationTemplate(): Promise<NavigationModule> {
  const dir = await Deno.makeTempDir({ prefix: 'ns-navigation-template-' });
  try {
    const route = (path: string) => `{ href: () => '${path}' }`;
    await Deno.writeTextFile(
      join(dir, 'router.ts'),
      `export const appRoutes = { home: ${route('/')}, dashboard: ${route('/dashboard')}, ` +
        `examples: ${route('/examples')}, health: ${route('/health')}, ` +
        `design: ${route('/design')}, records: ${route('/records')}, ` +
        `settings: ${route('/settings')}, signIn: ${route('/sign-in')} };\n` +
        `export const routePatterns = {};\n`,
    );
    const modulePath = join(dir, 'navigation.ts');
    await Deno.writeTextFile(
      modulePath,
      appNavigationTemplate.replace("from '@app/router.ts'", "from './router.ts'"),
    );
    return await import(toFileUrl(modulePath).href) as NavigationModule;
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

describe('app route template rendering', () => {
  it('telemetry example resolves env then running AppHost and renders unavailable guidance', () => {
    assertStringIncludes(
      appTelemetryExampleSharedTemplate,
      "import { AspirePsDashboardReader, resolveTelemetryEndpoint } from '@netscript/mcp';",
    );
    assertStringIncludes(
      appTelemetryExampleSharedTemplate,
      'NETSCRIPT_TELEMETRY_ENDPOINT',
    );
    assertStringIncludes(
      appTelemetryExampleSharedTemplate,
      'ASPIRE_DASHBOARD_PORT',
    );
    assertStringIncludes(
      appTelemetryExampleSharedTemplate,
      'resolved.httpsFallback ?? resolved.endpoint',
    );
    assertStringIncludes(
      appTelemetryExampleSharedTemplate,
      "source === 'default'",
    );
    assertStringIncludes(
      appTelemetryExampleSharedTemplate,
      'dashboard unavailable — run `aspire ps`',
    );
    assert(!appTelemetryExampleSharedTemplate.includes('18888'));
  });

  it('router.ts keeps the service alias on the Fresh-derived resource route', async () => {
    const adapter = makeAdapter();
    const output = await adapter.render(appRouterTemplate, SAMPLE_APP_VARS);
    assertStringIncludes(
      output,
      "import { createRouteReference } from '@netscript/fresh/route';",
    );
    assertStringIncludes(
      output,
      "import { routePatterns } from './.generated/manifest.ts';",
    );
    assertStringIncludes(
      output,
      "import { routes as generatedRoutes } from './.generated/routes.ts';",
    );
    assertStringIncludes(output, 'export { routePatterns };');
    assertStringIncludes(output, '...generatedRoutes,');
    assertStringIncludes(output, '...generatedRoutes.examples,');
    assert(!output.includes("createRouteReference('/examples/team-members'"));
    assertStringIncludes(output, 'export const appRoutes = {');
    assertStringIncludes(output, 'home: routes.$route,');
    assertStringIncludes(output, 'dashboard: routes.dashboard.$route,');
    assertStringIncludes(output, 'health: routes.health.$route,');
    assertStringIncludes(output, 'examples: routes.examples.$route,');
    assertStringIncludes(
      output,
      'teamMembers: generatedRoutes.examples.teamMembers.$route,',
    );
    assertStringIncludes(
      output,
      'serviceExample: routes.examples.teamMembers.$route,',
    );
    assertStringIncludes(output, 'crudExample: routes.examples.crud.$route,');
    assertStringIncludes(
      output,
      "designTokens: createRouteReference('/design/tokens'",
    );
    assertStringIncludes(output, "id: 'design.components'");
    assertStringIncludes(output, "id: 'design.composition'");
    assertStringIncludes(output, 'export const appRouter = {');
  });

  it('CRUD reference remains routed but the overview does not advertise an unrelated mutation', async () => {
    const adapter = makeAdapter();
    const router = await adapter.render(appRouterTemplate, SAMPLE_APP_VARS);
    const home = await adapter.render(appIndexRouteTemplate, SAMPLE_APP_VARS);
    assertEquals(directAppRouteTargets(router).get('crudExample'), 'routes.examples.crud.$route');
    assert(!home.includes('appRoutes.crudExample.href()'));
    assertStringIncludes(home, 'loadScaffoldRecords(ctx.req)');
  });

  it('dynamic order route is registered, aliased, and linked from examples', async () => {
    const adapter = makeAdapter();
    const router = await adapter.render(appRouterTemplate, SAMPLE_APP_VARS);
    const examples = await adapter.render(
      appExamplesIndexRouteTemplate,
      SAMPLE_APP_VARS,
    );

    assert(
      TEMPLATE_MANIFEST.map((asset) => String(asset.path)).includes(
        'app/routes/examples/orders/[id].tsx.template',
      ),
      'dynamic order route template must be registered',
    );
    assertStringIncludes(
      router,
      'order: generatedRoutes.examples.orders.$id.$route,',
    );
    assertStringIncludes(
      examples,
      "appRoutes.order.href({ path: { id: 'route-reference' } })",
    );
  });

  it('dynamic order route binds inferred ctx.path and derives its self href from that value', () => {
    const route = appOrderExampleRouteTemplate;

    assertStringIncludes(route, '.withRoute(appRoutes.order)');
    assertStringIncludes(route, 'const id: string = ctx.path.id;');
    assertStringIncludes(
      route,
      'const selfHref = ctx.route.href({ path: { id } });',
    );
    assertStringIncludes(route, 'data-order-id={id}');
    assertStringIncludes(route, 'href={selfHref}');
    assert(!route.includes('ctx.params'));
    assert(!route.includes('ctx.url'));
    assert(!route.includes('order-42'));
  });

  it('rejects duplicate direct appRoutes targets', async () => {
    const output = await makeAdapter().render(
      appRouterTemplate,
      SAMPLE_APP_VARS,
    );
    assertUniqueDirectAppRouteTargets(output);
  });

  it('utils.ts re-exports a typed definePage helper', () => {
    assertStringIncludes(
      appUtilsTemplate,
      "import { definePage as createDefinePage } from '@netscript/fresh/builders';",
    );
    assertStringIncludes(appUtilsTemplate, 'export function definePage()');
    assertStringIncludes(appUtilsTemplate, 'return createDefinePage<State>();');
  });

  it('app shell imports design CSS and avoids favicon console noise', async () => {
    const adapter = makeAdapter();
    const appShell = await adapter.render(appAppTemplate, SAMPLE_APP_VARS);
    assertStringIncludes(appClientTemplate, "import './assets/styles.css';");
    assertStringIncludes(appClientTemplate, "import './assets/design.css';");
    assertStringIncludes(appShell, "from '@app/lib/theme/settings.ts'");
    assertStringIncludes(appShell, '@layer theme, base, ns-chart, components, utilities;');
    assertStringIncludes(appShell, '<ChartProvider settings={themeCharts(preset)}>');
    assertStringIncludes(appShell, '<IconProvider iconSet={ICON_SETS[icons]}>');
    assertStringIncludes(appShell, "<link rel='icon' href='data:,' />");
  });

  it('home and dashboard share the real capability overview with request-scoped loaders', async () => {
    const adapter = makeAdapter();
    for (
      const [template, layer, routeName] of [
        [appIndexRouteTemplate, 'home', 'home'],
        [appDashboardRouteTemplate, 'dashboard', 'dashboard'],
      ] as const
    ) {
      const route = await adapter.render(template, SAMPLE_APP_VARS);
      assertStringIncludes(route, `.withRoute(appRoutes.${routeName})`);
      assertStringIncludes(route, `.withLayer('${layer}', View`);
      assertStringIncludes(route, 'loadScaffoldRecords(ctx.req)');
      assertStringIncludes(route, 'readScaffoldCapabilities(ctx.req, records)');
      assertStringIncludes(route, 'export { page as default };');
      assert(!route.includes("name: 'api-gateway'"));
    }
    assertStringIncludes(appHomeViewTemplate, "export { default } from './dashboard-view.tsx';");
    const view = await adapter.render(appDashboardViewTemplate, SAMPLE_APP_VARS);
    for (
      const fragment of [
        'StatsGrid',
        'RecordTable',
        'CapabilityEmpty',
        'data.totals.records.current',
        "<OverTime x='label' y='value'",
        "<Ranking name='label' value='value'",
        'label: scaffoldStatuses[item.status].label, value: item.count',
        'developmentReferencesAvailable() &&',
        'href={appRoutes.design.href()}',
        'href={appRoutes.designComposition.href()}',
      ]
    ) assertStringIncludes(view, fragment);
    assert(!view.includes('Acme Robotics'));
    assert(!view.includes('Deployment readiness'));
  });

  it('health route keeps the builder in health.tsx and the probe payload in shared helpers', async () => {
    const adapter = makeAdapter();
    const route = await adapter.render(appHealthRouteTemplate, SAMPLE_APP_VARS);
    const view = await adapter.render(appHealthViewTemplate, SAMPLE_APP_VARS);
    const shared = await adapter.render(
      appHealthSharedTemplate,
      SAMPLE_APP_VARS,
    );
    assertStringIncludes(
      route,
      "import HealthView from './(_components)/health-view.tsx';",
    );
    assertStringIncludes(
      route,
      "import { buildLivenessPayload, buildPayload, toHealthRouteData } from './(_shared)/health.ts';",
    );
    assertStringIncludes(route, "import { appRoutes } from '@app/router.ts';");
    assertStringIncludes(route, "import { definePage } from '@app/utils.ts';");
    assertStringIncludes(route, 'export const healthPage = definePage()');
    assertStringIncludes(route, '.withRoute(appRoutes.health)');
    assertStringIncludes(route, ".withHandler('GET', async (ctx) => {");
    assertStringIncludes(route, '.build();');
    assertStringIncludes(
      route,
      'export const { handler, default: page } = healthPage;',
    );
    assertStringIncludes(view, 'export default function HealthView');
    assertStringIncludes(view, 'Resource status');
    assert(!view.includes('JSON.stringify'));
    assertStringIncludes(view, 'resource.latencyMs');
    assertStringIncludes(shared, 'export interface HealthPayload {');
    assertStringIncludes(shared, 'export async function buildPayload');
    assertStringIncludes(shared, 'export function toHealthRouteData');
  });

  // Regression guard for #954. The Aspire AppHost probes this route to decide whether
  // the app is healthy, and its probe sends no `Accept` header. The route must therefore
  // render through the page layer by default — a JSON short-circuit on an unspecific
  // Accept would make the probe pass while every real page returns 500.
  it('health route renders through SSR unless the caller asks for JSON only', async () => {
    const adapter = makeAdapter();
    const route = await adapter.render(appHealthRouteTemplate, SAMPLE_APP_VARS);

    assertStringIncludes(route, "'panel',");
    assertStringIncludes(route, 'HealthView,');
    assertStringIncludes(route, '.withLayout((slots) => slots.panel())');
    assertStringIncludes(
      route,
      "accept.includes('application/json') && !accept.includes('text/html')",
    );
    assertStringIncludes(route, 'return { data: { payload } };');
    assert(
      route.indexOf('if (accept.includes(') <
        route.indexOf('return { data: { payload } };'),
      'the JSON branch must be the guarded exception; SSR is the fall-through the probe hits',
    );
  });

  it('layout composes shared chrome and preserves both partial boundaries', async () => {
    const output = await makeAdapter().render(appLayoutTemplate, SAMPLE_APP_VARS);
    for (
      const fragment of [
        "import { Partial } from '@netscript/fresh-runtime/runtime';",
        'visibleNavigation',
        'if (!rendersAppChrome(url.pathname)) {',
        'const navigation = visibleNavigation();',
        '<SidebarShell',
        '<ThemeToggle />',
        '<WorkspaceCommands',
        'test-project',
        'isCurrentNavigation(item, pathname)',
      ]
    ) assertStringIncludes(output, fragment);
    assertEquals(output.split("<Partial name='page'>").length - 1, 2);
    assert(!output.includes('showScaffoldChrome'));
    assert(!output.includes('url.pathname === homeHref'));
  });

  it('navigation links generated workspace routes and makes sign-in and design chromeless', async () => {
    const router = await makeAdapter().render(appRouterTemplate, SAMPLE_APP_VARS);
    const appRouteKeys = new Set(directAppRouteTargets(router).keys());
    const linkedKeys = [...appNavigationTemplate.matchAll(/href: appRoutes\.(\w+)\.href\(\)/g)]
      .map((match) => match[1]);
    assertEquals(linkedKeys, [
      'dashboard',
      'records',
      'settings',
      'signIn',
      'examples',
      'health',
      'design',
    ]);
    for (const key of linkedKeys) assert(appRouteKeys.has(key), `appRoutes.${key} must exist`);
    const navigation = await importNavigationTemplate();
    for (const path of ['/', '/notes', '/health', '/designer', '/sign-in-later']) {
      assert(navigation.rendersAppChrome(path), path);
    }
    for (const path of ['/design', '/design/tokens', '/sign-in']) {
      assert(!navigation.rendersAppChrome(path), path);
    }
    const byLabel = new Map(navigation.appNavigation.map((item) => [item.label, item]));
    assert(navigation.isCurrentNavigation(byLabel.get('Examples')!, '/examples/crud'));
    assert(navigation.isCurrentNavigation(byLabel.get('Records')!, '/records/1'));
    assert(navigation.isCurrentNavigation(byLabel.get('Overview')!, '/dashboard'));
    assert(!navigation.isCurrentNavigation(byLabel.get('Overview')!, '/dashboard/settings'));
  });

  it('design route templates use NetScript page builders and scoped route files', async () => {
    const adapter = makeAdapter();
    const layout = await adapter.render(
      appDesignLayoutTemplate,
      SAMPLE_APP_VARS,
    );
    const tokensRoute = await adapter.render(
      appDesignTokensRouteTemplate,
      SAMPLE_APP_VARS,
    );
    const componentsRoute = await adapter.render(
      appDesignComponentsRouteTemplate,
      SAMPLE_APP_VARS,
    );
    const compositionRoute = await adapter.render(
      appDesignCompositionRouteTemplate,
      SAMPLE_APP_VARS,
    );

    assertStringIncludes(
      layout,
      "import SidebarToggle from '@app/islands/ui/SidebarToggle.tsx';",
    );
    assertStringIncludes(
      layout,
      "import ThemeToggle from '@app/islands/ui/ThemeToggle.tsx';",
    );
    assertStringIncludes(layout, "import { appRoutes } from '@app/router.ts';");
    assertStringIncludes(layout, 'href: appRoutes.designTokens.href()');
    assertStringIncludes(layout, 'test-project');
    assertStringIncludes(
      appDesignIndexRouteTemplate,
      'return ctx.redirect(appRoutes.designTokens.href());',
    );
    assertStringIncludes(
      tokensRoute,
      "import DesignTokensView from './(_components)/tokens-view.tsx';",
    );
    assertStringIncludes(tokensRoute, '.withRoute(appRoutes.designTokens)');
    assertMatch(tokensRoute, /\.withLayer\(\s*['"]tokens['"],\s*DesignTokensView\b/);
    assertStringIncludes(
      componentsRoute,
      "import DesignComponentsView from './(_components)/components-view.tsx';",
    );
    assertStringIncludes(
      componentsRoute,
      '.withRoute(appRoutes.designComponents)',
    );
    assertStringIncludes(
      componentsRoute,
      ".withLayer('components', DesignComponentsView",
    );
    assertStringIncludes(
      compositionRoute,
      "import DesignCompositionView from './(_components)/composition-view.tsx';",
    );
    assertStringIncludes(
      compositionRoute,
      '.withRoute(appRoutes.designComposition)',
    );
    assertStringIncludes(
      compositionRoute,
      ".withLayer('composition', DesignCompositionView",
    );
    assertStringIncludes(
      appDesignTokensViewTemplate,
      "import TokenClipboard from '../(_islands)/TokenClipboard.tsx';",
    );
    assertStringIncludes(
      appDesignTokensViewTemplate,
      "from '../(_shared)/tokens.ts';",
    );
    assertStringIncludes(
      appDesignComponentsViewTemplate,
      "from '../(_shared)/registry.ts';",
    );
    assertStringIncludes(
      appDesignComponentsViewTemplate,
      "from '../(_islands)/FloatingSurfaceDemo.tsx';",
    );
    assertStringIncludes(
      appDesignComponentsViewTemplate,
      "from '../(_islands)/FormControlsDemo.tsx';",
    );
    assertStringIncludes(appDesignComponentsViewTemplate, 'responsive-table');
    assertStringIncludes(appDesignCompositionViewTemplate, 'Composition');
    const catalog = await import(
      `data:application/typescript,${encodeURIComponent(appDesignRegistryTemplate)}`
    );
    assert(
      catalog.registryCatalog.some((item: { name: string }) => item.name === 'responsive-table'),
    );
    assertStringIncludes(
      appDesignTokensLibTemplate,
      "import manifest from '@app/assets/tokens.json'",
    );
    assertStringIncludes(
      appDesignFloatingSurfaceDemoTemplate,
      "import { Popover, Sheet, Tooltip } from '@netscript/fresh-ui/interactive';",
    );
    assertStringIncludes(
      appDesignComponentsViewTemplate,
      "<FormControlsDemo kind='loading-button' />",
    );
    assertStringIncludes(appDesignComponentsViewTemplate, '<DesktopDemo kind={name} />');
    assertStringIncludes(appDesignFormControlsDemoTemplate, "from '@app/components/ui/mod.ts';");
    for (
      const name of [
        'SecretField',
        'KeyValueEditor',
        'ChipsInput',
        'DesktopTrayMenu',
        'DesktopOnly',
      ]
    ) {
      assertStringIncludes(appDesignFormControlsDemoTemplate, '<' + name);
    }
    assertStringIncludes(appDesignFormControlsDemoTemplate, '<Button loading>Deploying</Button>');
    assertStringIncludes(appDesignTokenClipboardTemplate, '[data-token-copy]');
    assertStringIncludes(appDesignCssTemplate, '.ns-tokens-page');
    assert(!appDesignCssTemplate.includes('repeating-linear-gradient'));
  });

  it('design route middleware refuses every mode except literal development', async () => {
    const middleware = await readTemplateAsset(TEMPLATE_KEYS.appRoutesDesignMiddleware);
    const navigation = await readTemplateAsset(TEMPLATE_KEYS.appNavigation);

    assertStringIncludes(middleware, "import { define } from '@app/utils.ts';");
    assertStringIncludes(
      middleware,
      "import { developmentReferencesAvailable } from '@app/navigation.ts';",
    );
    assertStringIncludes(middleware, 'if (!developmentReferencesAvailable()) {');
    assertStringIncludes(middleware, "return new Response('Not Found', { status: 404 });");
    assertStringIncludes(middleware, 'return await ctx.next();');
    assert(
      middleware.indexOf('developmentReferencesAvailable()) {') < middleware.indexOf('ctx.next()'),
      'runtime refusal must happen before delegating to the design route',
    );
    assertStringIncludes(navigation, 'const env = Deno.env;');
    assertStringIncludes(
      navigation,
      "return (env.get('MODE') ?? env.get('NODE_ENV')) === 'development';",
    );
    assertEquals(navigation.includes("?? 'development'"), false);
  });

  it('the design predicate still reads the runtime env after the Fresh Vite transform', async () => {
    const navigation = await readTemplateAsset(TEMPLATE_KEYS.appNavigation);
    // Vite inlines import.meta.env.MODE while Deno.env remains a runtime read.
    const literal = 'export const nodeEnv = import.meta.env.MODE;\n' +
      "export const hostEnv = Deno.env.get('NODE_ENV');\n";
    const [transformed, inlined] = await freshViteTransform([navigation, literal]);
    assertMatch(inlined, /import\.meta\.env = .*"MODE":\s*"development"/);
    assertStringIncludes(inlined, 'nodeEnv = import.meta.env.MODE');
    assertMatch(inlined, /hostEnv = Deno\.env\.get\(["']NODE_ENV["']\)/);
    const header = /export function developmentReferencesAvailable\(\)\s*\{/.exec(transformed);
    assert(header, transformed);
    const rest = transformed.slice(header.index + header[0].length);
    const body = rest.slice(0, rest.search(/\n\}/));
    assertMatch(body, /env\.get\(["']MODE["']\)\s*\?\?\s*env\.get\(["']NODE_ENV["']\)/);
    assertEquals(
      /\?\?\s*["'](?:development|production)["']|["'](?:development|production)["']\s*===\s*["']/
        .test(body),
      false,
      `Vite inlined the environment:\n${body}`,
    );
    // A Vite development build replaces import.meta.env.MODE; the env read stays at runtime.
    const runtime = body.replace('import.meta.env.MODE', "'development'");
    const cases: readonly [Readonly<Record<string, string>>, boolean][] = [
      [{ NODE_ENV: 'development' }, true],
      [{ NODE_ENV: 'production' }, false],
      [{}, false],
      [{ MODE: 'development', NODE_ENV: 'production' }, true],
      [{ MODE: 'production', NODE_ENV: 'development' }, false],
    ];
    assertEquals(
      new Function('Deno', runtime)(undefined),
      false,
      'a hidden-Deno shim returns false',
    );
    for (const [env, expected] of cases) {
      const values = new Map(Object.entries(env));
      const run = new Function('Deno', runtime) as (deno: unknown) => boolean;
      assertEquals(run({ env: { get: (key: string) => values.get(key) } }), expected);

      for (
        const host of [
          { userAgent: 'Bun/1.5.0', versions: { bun: '1.5.0' } },
          { userAgent: 'Node.js/24', versions: { node: '24.24.0' } },
        ]
      ) {
        const runNonDeno = new Function('Deno', 'window', 'globalThis', runtime) as (
          deno: unknown,
          win: unknown,
          gt: unknown,
        ) => boolean;
        assertEquals(
          runNonDeno(undefined, undefined, {
            navigator: { userAgent: host.userAgent },
            process: { versions: host.versions, env },
          }),
          expected,
        );
      }
    }

    // Scaffold server capability helpers must remain free of Deno.* runtime globals.
    const capTemplate = await Deno.readTextFile(
      new URL('../../assets/app/lib/scaffold-capabilities.ts.template', import.meta.url),
    );
    const pluginCapTemplate = await Deno.readTextFile(
      new URL('../../assets/app/lib/scaffold-plugin-capabilities.ts.template', import.meta.url),
    );
    assertEquals(/\bDeno\./.test(capTemplate), false);
    assertEquals(/\bDeno\./.test(pluginCapTemplate), false);
  });

  it('design links appear only when the design middleware would serve them (#2410)', async () => {
    const navigation = await readTemplateAsset(TEMPLATE_KEYS.appNavigation);
    const adapter = makeAdapter();
    const dashboard = await adapter.render(appDashboardViewTemplate, SAMPLE_APP_VARS);
    const predicate = navigation.slice(
      navigation.indexOf('export function developmentReferencesAvailable(): boolean {'),
      navigation.indexOf('/** Navigation and command results'),
    );
    // Vite bundles /design only in development mode, and the middleware also needs a
    // development runtime; the shared predicate requires both.
    assertStringIncludes(predicate, "if (import.meta.env.MODE !== 'development') return false;");
    assertStringIncludes(predicate, "env.get('MODE') ?? env.get('NODE_ENV')");
    assertStringIncludes(
      navigation,
      'return appNavigation.filter((item) => !item.developmentOnly || references);',
    );
    assertStringIncludes(navigation, "value.startsWith('/design') && !references ? 0 : 1");
    assertStringIncludes(
      dashboard,
      "import { developmentReferencesAvailable } from '@app/navigation.ts';",
    );
    for (const source of [navigation.replace(predicate, ''), dashboard]) {
      assertEquals(
        source.includes('import.meta.env'),
        false,
        'design links must not use a second, build-time-only condition',
      );
    }
  });

  it('examples landing route keeps the builder in index.tsx and the cards in a child view', async () => {
    const adapter = makeAdapter();
    const route = await adapter.render(
      appExamplesIndexRouteTemplate,
      SAMPLE_APP_VARS,
    );
    const view = await adapter.render(appExamplesViewTemplate, SAMPLE_APP_VARS);
    assertStringIncludes(
      route,
      "import ExamplesView from './(_components)/examples-view.tsx';",
    );
    assertStringIncludes(route, "import { appRoutes } from '@app/router.ts';");
    assertStringIncludes(route, "import { definePage } from '@app/utils.ts';");
    assertStringIncludes(route, 'export const examplesPage = definePage()');
    assertStringIncludes(route, '.withRoute(appRoutes.examples)');
    assertStringIncludes(
      route,
      'canonicalHref: appRoutes.serviceExample.href()',
    );
    assertStringIncludes(route, 'href: appRoutes.serviceExample.href()');
    assertStringIncludes(route, "title: 'team-members resource'");
    assert(!route.includes('href: appRoutes.crudExample.href()'));
    assert(!route.includes("title: 'TeamMember CRUD'"));
    assertStringIncludes(
      route,
      "description: 'Your generated typed service flow.'",
    );
    assertStringIncludes(route, 'appRoutes.telemetryExample.href()');
    assertStringIncludes(route, '.build();');
    assertStringIncludes(route, 'export { page as default };');
    assertStringIncludes(view, 'interface ExamplesViewProps {');
    assertStringIncludes(view, 'workspace-example-list');
    assertStringIncludes(view, 'href={canonicalHref}');
    assertStringIncludes(view, 'Open team-members flow');
  });

  it('static directory-pattern route uses registry form, table, and detail blocks', async () => {
    const adapter = makeAdapter();
    const route = await adapter.render(
      appCrudExampleRouteTemplate,
      SAMPLE_APP_VARS,
    );
    const view = await adapter.render(
      appCrudExampleViewTemplate,
      SAMPLE_APP_VARS,
    );
    assertStringIncludes(
      route,
      "import CrudExampleView from './(_components)/crud-view.tsx';",
    );
    assertStringIncludes(route, "import { appRoutes, routes } from '@app/router.ts';");
    assertStringIncludes(route, '.withRoute(routes.examples.crud.$route)');
    assertStringIncludes(
      route,
      "title: 'Directory pattern | test-project'",
    );
    assertStringIncludes(
      route,
      "description: 'Empty table reference. Open Records for connected service data.'",
    );
    assertStringIncludes(route, ".withLayer('crud', CrudExampleView");
    assertStringIncludes(route, 'records: [] as const');
    assert(!route.includes("name: 'Acme Robotics'"));
    assertStringIncludes(view, "<Badge variant='primary'>Pattern</Badge>");
    assertStringIncludes(view, '<h1>Directory pattern</h1>');
    assertStringIncludes(
      view,
      'href={serviceHref}',
    );
    assertStringIncludes(view, 'FilterForm');
    assertStringIncludes(view, 'ResponsiveTable');
    assertStringIncludes(view, 'DetailLayout');
    assertStringIncludes(view, 'No accounts match these filters');
    assert(!view.includes("class='flex"));
    assert(!view.includes("class='grid"));
  });

  it('example service template wires the selected service client and query helpers', async () => {
    const adapter = makeAdapter();
    const output = await adapter.render(
      appExampleServiceQueryTemplate,
      SAMPLE_APP_VARS,
    );
    assertStringIncludes(
      output,
      "import { createServiceClient } from '@netscript/sdk/client';",
    );
    assertStringIncludes(
      output,
      "import { createQueryFactories } from '@netscript/sdk/query';",
    );
    assert(!output.includes('bridgeInvalidation'));
    const sdkImportSpecifiers = [
      ...new Set(
        [...output.matchAll(/from '(@netscript\/sdk\/[^']+)'/g)].map((match) => match[1]),
      ),
    ].sort();
    assertEquals(sdkImportSpecifiers, [
      '@netscript/sdk/client',
      '@netscript/sdk/query',
    ]);
    assertStringIncludes(output, 'TeamMembersContractV1,');
    assertStringIncludes(
      output,
      "export const teamMembersName = 'team-members';",
    );
    assertStringIncludes(
      output,
      "export const teamMembersRouterName = 'teamMembers';",
    );
    assertStringIncludes(
      output,
      'export const teamMembersClient = createServiceClient<typeof teamMembersContract>({',
    );
    assertStringIncludes(output, 'routerName: teamMembersRouterName,');
    const queries = 'export const teamMembersQueries = createQueryFactories({';
    const invalidation =
      'export const teamMembersListInvalidation = { queryKey: teamMembersQueries.list.clientKey() } as const;';
    assertStringIncludes(output, queries);
    assertStringIncludes(output, invalidation);
    assert(output.indexOf(invalidation) > output.indexOf(queries));
  });

  it('derives the service route from the neutral Form-B sidecar after rendering', async () => {
    const appRoot = await Deno.makeTempDir({
      prefix: 'netscript-init-form-b-',
    });
    try {
      const leaves = await renderExampleServiceResourceSlice(
        { templateAdapter: makeAdapter(), process: new DenoProcess() },
        SAMPLE_APP_VARS,
        resourceSliceTemplates,
      );
      for (const leaf of leaves) {
        const path = join(appRoot, leaf.path);
        await Deno.mkdir(join(path, '..'), { recursive: true });
        await Deno.writeTextFile(path, leaf.content);
      }

      const derived = writeFreshRouteManifestSync(appRoot);
      const serviceRoute = derived.discoveredRoutes.find((route) =>
        route.routePattern === '/examples/team-members'
      );
      assertEquals(serviceRoute?.pageModuleForm, 'sidecar');
      assertEquals(serviceRoute?.routeKeyPath, [
        'examples',
        'teamMembers',
        '$route',
      ]);
      assertStringIncludes(
        derived.routesSource,
        'bindRoutePattern(routeContract',
      );
      assertStringIncludes(
        leaves.find((leaf) => leaf.role === 'page')?.content ?? '',
        '.withRoute(appRoutes.teamMembers)',
      );
    } finally {
      await Deno.remove(appRoot, { recursive: true });
    }
  });

  it('service contract exposes typed CRUD schemas for the showcase mutations', async () => {
    const adapter = makeAdapter();
    const output = await adapter.render(
      serviceContractTemplate,
      SAMPLE_APP_VARS,
    );
    assertStringIncludes(output, 'createCrudContract');
    assertStringIncludes(output, 'TeamMemberSchema');
    assertStringIncludes(output, 'TeamMemberCreateInput');
    assertStringIncludes(output, 'TeamMemberUpdateInput');
  });

  it('service router binds CRUD use-cases without persistence dependencies', async () => {
    const adapter = makeAdapter();
    const output = await adapter.render(serviceV1RouterTemplate, {
      ...SAMPLE_APP_VARS,
      projectName: SAMPLE_APP_VARS.name,
      entityName: 'team-member',
    });
    assertStringIncludes(output, 'createTeamMembersV1(application: TeamMembersApplication)');
    for (const operation of ['list', 'delete']) {
      assertStringIncludes(output, `v1.teamMembers.${operation}.handler`);
      assertStringIncludes(output, `application.${operation}(`);
    }
    for (const operation of ['create', 'update']) {
      assertStringIncludes(
        output,
        `v1.teamMembers.$context<ServiceHandlerContext>().${operation}.handler`,
      );
    }
    assertStringIncludes(output, 'application.create(input, actor(context))');
    assertStringIncludes(output, 'application.update(input.id, input.data, actor(context))');
    assert(!output.includes('@database'));
    assert(!output.includes('context.db'));
  });
});

// Run the template through the same Vite 8 SSR transform chain used by the app.
async function freshViteTransform(sources: readonly string[]): Promise<readonly string[]> {
  const script = `
import { createServer } from 'vite';
import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
const sources = JSON.parse(await new Response(Deno.stdin.readable).text());
const root = await Deno.makeTempDir({ prefix: 'fresh-transform-' });
const server = await createServer({
  root, configFile: false, logLevel:'silent', server:{middlewareMode:true, watch:null, hmr:false, ws:false},
  plugins: [createNetScriptVitePlugin({ appRoot: root, workspaceRoot: root, islandSpecifiers: [] })],
});
try {
  const results = [];
  const ssr = server.environments.ssr;
  for (const [index, source] of sources.entries()) {
    const id = '/app/navigation-' + index + '.ts';
    await ssr.moduleGraph.ensureEntryFromUrl(id);
    results.push((await ssr.pluginContainer.transform(source, id)).code);
  }
  console.log(JSON.stringify(results));
} finally { await server.close(); await Deno.remove(root,{ recursive:true }); }
`;
  const child = new Deno.Command(Deno.execPath(), {
    args: ['eval', '--frozen', '--cached-only', '--ext=ts', script],
    cwd: new URL('../../../../../fresh/', import.meta.url),
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(JSON.stringify(sources)));
  await writer.close();
  const output = await child.output();
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  return JSON.parse(new TextDecoder().decode(output.stdout));
}
