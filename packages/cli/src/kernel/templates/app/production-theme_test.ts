import { defineConfigAsync } from '@netscript/config';
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { walk } from '@std/fs/walk';
import { join, toFileUrl } from '@std/path';

Deno.test('production route template graph imports only small theme metadata', async () => {
  const root = new URL('../../assets/app/', import.meta.url);
  const templates = new Map<string, string>();
  for await (const entry of walk(root, { includeDirs: false, exts: ['.template'] })) {
    const path = new URL(`file://${entry.path}`).href.slice(root.href.length).replace(
      /\.template$/,
      '',
    );
    templates.set(path, await Deno.readTextFile(entry.path));
  }
  const routeFilters: Record<'development' | 'production', readonly RegExp[]> = {
    development: [],
    production: [],
  };
  const configRoot = await Deno.makeTempDir({ prefix: 'netscript-production-theme-' });
  try {
    // Capture the actual config callback's Fresh options without starting its plugin side effects.
    const stubs = `
const config = {deploy:{ nitroPreset:'node-server' }};
export let freshOptions: { unifiedRuntime?: {preset?: string}; ignore?: readonly RegExp[]; islandSpecifiers?: readonly string[] } | undefined;
const createNetScriptVitePlugin = (options: NonNullable<typeof freshOptions>) => { freshOptions = options; return {}; };
const tailwindCSS = () => ({});
const loadEnv = (..._args: readonly string[]): Record<string, string> => ({});
const defineConfig = (configure: (env: { mode: string }) => unknown) => configure;
`;
    const configPath = join(configRoot, 'vite.config.ts');
    await Deno.writeTextFile(
      configPath,
      stubs +
        templates.get('vite.config.ts')!.replace(/^import .* from '(?!node:)[^']+';\r?\n/gm, ''),
    );
    const config = await import(toFileUrl(configPath).href);
    for (const mode of ['development', 'production'] as const) {
      await config.default({ mode, command: mode === 'production' ? 'build' : 'serve' });
      assertEquals(
        config.freshOptions.unifiedRuntime.preset,
        Deno.env.get('NITRO_PRESET')?.trim() || 'node-server',
      );
      assertEquals(config.freshOptions.islandSpecifiers, ['@netscript/fresh/defer/island']);
      const ignored: unknown = config.freshOptions?.ignore;
      assert(Array.isArray(ignored) && ignored.every((pattern) => pattern instanceof RegExp));
      routeFilters[mode] = ignored;
    }
  } finally {
    await Deno.remove(configRoot, { recursive: true });
  }
  const companions = /\.(layout|route)\.[jt]sx?$/;
  assertEquals(routeFilters.development, [companions]);
  assertEquals(routeFilters.production.length, 2);
  for (const filters of Object.values(routeFilters)) {
    for (
      const path of ['/app/routes/orders/index.layout.tsx', '/app/routes/orders/index.route.ts']
    ) {
      assert(filters.some((pattern) => pattern.test(path)));
    }
    assert(!filters.some((pattern) => pattern.test('/app/routes/orders/index.tsx')));
  }
  for (
    const path of [
      '/app/routes/(design)/design/tokens.tsx',
      'C:\\app\\routes\\(design)\\design\\tokens.tsx',
    ]
  ) {
    assert(
      !routeFilters.development.some((pattern) => pattern.test(path)) &&
        routeFilters.production.some((pattern) => pattern.test(path)),
      'Production Vite routes must exclude the eager design-only token catalog import',
    );
  }
  const seen = new Set<string>();
  function visit(path: string) {
    if (seen.has(path)) return;
    seen.add(path);
    assert(!path.endsWith('tokens.json'), `Production imports full manifest through ${path}`);
    assert(!path.includes('(design)'), `Production imports a design module: ${path}`);
    const content = templates.get(path);
    if (!content) return;
    for (const match of content.matchAll(/(?:from\s*|import\s*\(?\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      const next = specifier.startsWith('@app/')
        ? specifier.slice(5)
        : specifier.startsWith('.')
        ? new URL(specifier, new URL(path, root)).href.slice(root.href.length)
        : undefined;
      if (next) visit(next);
    }
  }
  const productionRoutes = [...templates.keys()].filter((path) =>
    path.startsWith('routes/') &&
    !routeFilters.production.some((pattern) => pattern.test(`/app/${path}`))
  );
  assert(productionRoutes.length > 5);
  for (const path of productionRoutes) visit(path);
  assert(seen.has('lib/theme.ts'));
  assert(seen.has('assets/theme-preset.json'));
  assert(seen.has('assets/fonts.json'));
  const designLayout = templates.get('routes/(design)/design/_layout.tsx')!;
  assertStringIncludes(designLayout, "from './(_shared)/theme.ts'");
  const preview = templates.get('routes/(design)/design/(_shared)/theme.ts')!;
  assert(preview.includes("from '@app/assets/tokens.json'"));
  const route = templates.get('routes/(design)/design/tokens.tsx')!;
  assertEquals([...route.matchAll(/\.withRoute\(/g)].length, 1);
  assert(route.includes('.withRoute(appRoutes.designTokens)'));
});

Deno.test('generated Vite resolves async project presets, blank overrides and absent service settings', async () => {
  const root = await Deno.makeTempDir();
  const app = join(root, 'apps/web');
  const preset = Deno.env.get('NITRO_PRESET');
  const services = Deno.env.get('NETSCRIPT_UNIFIED_SERVICES');
  try {
    await Deno.mkdir(app, { recursive: true });
    const template = await Deno.readTextFile(
      new URL('../../assets/app/vite.config.ts.template', import.meta.url),
    );
    const file = join(app, 'vite.config.ts');
    await Deno.writeTextFile(
      file,
      `
let config;
export function use(input){config=input;}
const createNetScriptVitePlugin = (options)=>options;
const tailwindCSS=()=>({});
const loadEnv=()=>({});
const defineConfig=(options)=>options;
` + template.replace(/^import .* from '(?!node:)[^']+';\r?\n/gm, ''),
    );
    const vite = await import(toFileUrl(file).href);
    vite.use(
      defineConfigAsync(() =>
        Promise.resolve({
          name: 'acme',
          databases: { config: [] },
          deploy: { nitroPreset: 'node-server' },
        })
      ),
    );
    const build = () => vite.default({ command: 'build', mode: 'production' });
    Deno.env.delete('NETSCRIPT_UNIFIED_SERVICES');
    Deno.env.delete('NITRO_PRESET');
    assertEquals((await build()).plugins.at(-1).unifiedRuntime.preset, 'node-server');
    Deno.env.set('NITRO_PRESET', '');
    assertEquals((await build()).plugins.at(-1).unifiedRuntime.preset, 'node-server');
    Deno.env.set('NITRO_PRESET', 'deno-server');
    assertEquals((await build()).plugins.at(-1).unifiedRuntime.preset, 'deno-server');
    Deno.env.set('NETSCRIPT_UNIFIED_SERVICES', 'orders');
    await Deno.mkdir(join(root, 'dotnet/AppHost'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'dotnet/AppHost/appsettings.json'),
      JSON.stringify({ NetScript: { Services: { orders: { Enabled: true } } } }),
    );
    const legacy = await build();
    const entries = legacy.plugins.find((plugin: { name: string }) =>
      plugin.name === 'netscript:service-entries'
    );
    assertStringIncludes(entries.load('\0virtual:netscript-services'), 'serviceBuilder');
    await Deno.writeTextFile(join(root, 'appsettings.json'), '{}');
    await assertRejects(
      build,
      Error,
      'service "orders": it is not in appsettings.json. Available services: none.',
    );
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          Services: {
            orders: { Enabled: false },
            billing: {},
            members: { Runtime: 'Deno' },
            reports: { Runtime: 'python' },
            Invoices: {},
            stock: null,
          },
        },
      }),
    );
    await assertRejects(
      build,
      Error,
      'service "orders": it is disabled in appsettings.json. Available services: billing, members.',
    );
    Deno.env.set('NETSCRIPT_UNIFIED_SERVICES', 'reports');
    await assertRejects(build, Error, 'service "reports": it does not run on Deno.');
    Deno.env.set('NETSCRIPT_UNIFIED_SERVICES', 'Invoices');
    await assertRejects(build, Error, 'service "Invoices": the name must start with a lowercase');
    Deno.env.set('NETSCRIPT_UNIFIED_SERVICES', 'stock');
    await assertRejects(build, Error, 'service "stock": it is not in appsettings.json.');
    Deno.env.set('NETSCRIPT_UNIFIED_SERVICES', 'members, members');
    await assertRejects(build, Error, 'service "members": it is in the list twice.');
    const dev = await vite.default({ command: 'serve', mode: 'development' });
    assertEquals(dev.plugins[1].load('\0virtual:netscript-services'), 'export default [];');
  } finally {
    for (
      const [key, value] of [['NITRO_PRESET', preset], [
        'NETSCRIPT_UNIFIED_SERVICES',
        services,
      ]] as const
    ) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
    await Deno.remove(root, { recursive: true });
  }
});
