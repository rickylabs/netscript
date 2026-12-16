// Only this launcher resolves browser exports. The SSR builder and browser driver
// run in separate processes with normal Deno resolution and one isolated lock.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import 'pkce-challenge';
import config from './deno.json' with { type: 'json' };

const root = resolve('../../..');
const ui = join(root, 'packages/fresh-ui');
const pkce = fileURLToPath(import.meta.resolve('pkce-challenge'));
assert(pkce.endsWith('.browser.js'), 'Expected the browser export for MCP Apps');
const flags = ['--config=deno.json', '--lock=deno.lock', '--frozen'];

async function deno(args: string[], cwd = Deno.cwd()) {
  const result = await new Deno.Command(Deno.execPath(), { args, cwd, stderr: 'inherit' }).output();
  const output = new TextDecoder().decode(result.stdout);
  if (!result.success) throw Error('deno ' + args[0] + ' failed (' + result.code + ')\n' + output);
  return output;
}

function sources(dir: string) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) =>
    /\.tsx?$/.test(name)
  ).map((name) => join(dir, name));
}

// Read only declared entry points, never the Fresh 2 workspace's import map.
// Explicit --import-map prevents local package discovery from loading its catalog.
function workspaceExports() {
  const entries: Record<string, string> = {};
  for (
    const member of [
      'ai',
      'contracts',
      'fresh-runtime',
      'fresh-ui',
      'fresh-ui-themes',
      'sdk',
      'telemetry',
    ]
  ) {
    const dir = join(root, 'packages', member);
    const manifest: { name: string; exports: Record<string, string> } = JSON.parse(
      Deno.readTextFileSync(join(dir, 'deno.json')),
    );
    for (const [key, file] of Object.entries(manifest.exports)) {
      entries[manifest.name + key.slice(1)] = join(dir, file);
    }
  }
  return entries;
}

async function checkGraph(target: string) {
  const graph: { modules: { npmPackage?: string }[] } = JSON.parse(
    await deno(['info', '--json', ...flags, target]),
  );
  const versions = new Set(
    graph.modules.map((m) => m.npmPackage?.split('_')[0]).filter((v) => v?.startsWith('preact@')),
  );
  assert.deepEqual(versions, new Set(['preact@11.2.0']));
}

const app = await Deno.makeTempDir({ prefix: 'fresh-ui-preact11-' });
try {
  const cli = JSON.parse(
    await deno([
      'run',
      '-A',
      '--frozen',
      'packages/cli/bin/netscript-dev.ts',
      'ui:add',
      'button',
      '--project-root',
      app,
      '--json',
    ], root),
  );
  const button = join(app, 'components/ui/button.tsx');
  assert(cli.copiedFiles.includes(button));
  assert.deepEqual(cli.drifted, []);
  const copied = sources(app);
  const island = join(app, 'routes/(_islands)/app.tsx');
  const route = join(app, 'routes/index.tsx');
  await Deno.mkdir(join(app, 'routes/(_islands)'), { recursive: true });
  await Deno.copyFile('fixture/app.tsx', island);
  await Deno.copyFile('fixture/index.tsx', route);
  const entries = workspaceExports();
  const exports = Object.entries(entries).filter(([name]) =>
    name === '@netscript/fresh-ui' || name.startsWith('@netscript/fresh-ui/')
  ).map(([, file]) => file);
  const { 'pkce-challenge': _browserExport, ...dependencies } = config.imports;
  const imports = {
    ...dependencies,
    ...entries,
    react: dependencies['preact/compat'],
    'react/jsx-runtime': dependencies['preact/jsx-runtime'],
    'fixture/modal': join(root, 'packages/fresh/tests/fixtures/fresh-ui-modal-browser/app.tsx'),
    'fixture/button': button,
    'fixture/app': island,
  };
  // ui:add still seeds Fresh 2 pins. Only this temporary app opts into the isolated graph.
  const map = join(app, 'deno.json');
  await Deno.writeTextFile(
    map,
    JSON.stringify(
      { imports },
      (_key, value) =>
        typeof value === 'string' && isAbsolute(value) ? pathToFileURL(value).href : value,
    ),
  );
  flags.push('--import-map=' + map);
  const all = [...sources(join(ui, 'src')), ...sources(join(ui, 'registry'))];
  const probes = [
    'a2ui_surface_renderer_test.tsx',
    'mcp_apps_frame_and_policy_test.tsx',
    'registry/components/ui/native-status.test.tsx',
  ].map((file) => join(ui, 'tests', file));
  const tests = new Set([
    ...probes,
    ...[
      'a2ui_catalog_compiler_test.ts',
      'consumer-render.test.tsx',
      'data-grid.test.tsx',
      'contracts/docs-navigation.test.tsx',
      'contracts/resizable.test.tsx',
      'registry/chart-data.test.tsx',
      'registry/docs-primitives.test.tsx',
    ].map((file) => join(ui, 'tests', file)),
    ...['runtime', 'registry/components/ui'].flatMap((dir) =>
      sources(join(ui, 'tests', dir)).filter((file) => /(?:_test|\.test)\.tsx?$/.test(file))
    ),
  ]);
  await deno([
    'check',
    '--unstable-kv',
    ...flags,
    ...all.map((file) => relative(Deno.cwd(), file)),
    ...exports,
    ...copied,
    route,
    island,
    'fixture/vite.config.ts',
    'preact11-stack_browser.ts',
  ]);
  for (const target of [button, island, ...probes]) await checkGraph(target);
  console.log(
    'Preact 11.2.0 checked',
    all.length,
    'sources,',
    exports.length,
    'exports,',
    copied.length,
    'ui:add files and the production fixture',
  );
  console.log('Running', tests.size, 'Fresh UI suites under Preact 11.2.0');
  console.log(
    await deno(['test', '--unstable-kv', '--allow-read', '--allow-env', ...flags, ...tests]),
  );
  console.log(await deno(['run', '-A', ...flags, 'fixture/vite.config.ts', app, pkce]));
  console.log(
    await deno([
      'run',
      '-A',
      '--unstable-no-legacy-abort',
      ...flags,
      'preact11-stack_browser.ts',
      app,
    ]),
  );
} finally {
  await Deno.remove(app, { recursive: true });
}
