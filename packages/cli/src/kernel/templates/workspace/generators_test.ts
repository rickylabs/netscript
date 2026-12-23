/**
 * @module generators_test
 *
 * Structural tests for Tier 1 workspace generators.
 */

import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../application/registries/template-registry.ts';
import { SCAFFOLD_WORKSPACE_CATALOG } from '../../constants/scaffold/scaffold-app-catalog.ts';
import { SCAFFOLD_DEFAULTS } from '../../constants/scaffold/scaffold-defaults.ts';
import { SCAFFOLD_JSR_RELEASE_PACKAGES } from '../../constants/scaffold/scaffold-workspace-packages.ts';
import { netscriptJsrSpecifier } from '../../constants/jsr-specifiers.ts';
import { generateAppTsConfig } from '../../adapters/templates/app/generate-app-tsconfig.ts';
import { generateDenoJson } from './deno-json.ts';
import {
  formatAspireDashboardResolutionFailure,
  generateAspireCliTaskRunner,
} from './aspire-cli-task.ts';
import { generateNetScriptConfig } from './netscript-config.ts';
import { generateReadme } from './generate-readme.ts';
import { generatePackageJson } from './package-json.ts';
import { generateTsConfig } from './tsconfig.ts';

// `generateNetScriptConfig` reads templates synchronously, which requires a
// previously-awaited registry hydration. These tests call the generators
// directly (outside the CLI dispatch path), so hydrate at module load.
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

Deno.test('generateTsConfig terminates parent lookup without claiming Deno files', () => {
  const result = JSON.parse(generateTsConfig());

  assertEquals(result, { files: [] });
  assert(!('extends' in result));
  assert(!('include' in result));
});

Deno.test('generateDenoJson emits the expected root workspace shape in JSR mode', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
  }));

  assertEquals(result.workspace, ['./contracts', './plugins', './aspire']);
  assertEquals(result.imports, {
    '@netscript/charts': netscriptJsrSpecifier('charts'),
    '@netscript/config': netscriptJsrSpecifier('config'),
    '@netscript/contracts': netscriptJsrSpecifier('contracts'),
    '@netscript/kv': netscriptJsrSpecifier('kv'),
    '@netscript/mcp': netscriptJsrSpecifier('mcp'),
    '@netscript/plugin': netscriptJsrSpecifier('plugin'),
  });
  assertEquals(result.minimumDependencyAge, {
    age: 'P1D',
    exclude: SCAFFOLD_JSR_RELEASE_PACKAGES.map((packageName) => `jsr:@netscript/${packageName}`),
  });
  assertEquals(result.nodeModulesDir, 'auto');
  assertEquals(result.unstable, ['raw-imports', 'kv', 'sloppy-imports']);
  assertEquals(result.exclude, [
    '**/node_modules',
    '**/.data',
    'dotnet',
    '**/.git',
    'aspire/.aspire',
    '**/.generated',
    '**/.fresh/**',
    '**/.nitro/**',
    '**/.output/**',
  ]);
  assertEquals(
    result.tasks.dev,
    'deno task --cwd apps/dashboard dev',
  );
  assertEquals(
    result.tasks['deps:closure'],
    'deno task --cwd apps/dashboard deps:closure',
  );
  assertEquals(
    result.tasks['deps:verify'],
    'deno run --allow-read --allow-env=DENO_DIR,LOCALAPPDATA,XDG_CACHE_HOME,HOME,USERPROFILE .netscript/verify-node-modules.ts',
  );
  assertEquals(
    result.tasks.check,
    'deno run --allow-read --allow-run=deno .netscript/quality-runner.ts check',
  );
  assertEquals(
    result.tasks.lint,
    'deno run --allow-read --allow-run=deno .netscript/quality-runner.ts lint',
  );
  assertEquals(
    result.tasks['fmt:check'],
    'deno run --allow-read --allow-run=deno .netscript/quality-runner.ts fmt-check',
  );
  assertEquals(
    result.tasks.fmt,
    'deno run --allow-read --allow-run=deno .netscript/quality-runner.ts fmt-write',
  );
  assertEquals(Object.keys(result.tasks), [
    'dev',
    'deps:closure',
    'deps:verify',
    'aspire:start',
    'aspire:start:isolated',
    'aspire:otel',
    'aspire:export',
    'check',
    'lint',
    'fmt:check',
    'fmt',
    'test',
  ]);
  assertEquals(Object.keys(result.fmt), [
    'useTabs',
    'lineWidth',
    'indentWidth',
    'semiColons',
    'singleQuote',
  ]);
});

Deno.test('generateDenoJson gives standalone workspaces their own Zod catalog', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'local',
  }));

  assertEquals(result.catalog, SCAFFOLD_WORKSPACE_CATALOG);
});

Deno.test('generatePackageJson pins the pre-window Deno runtime', () => {
  assertEquals(JSON.parse(generatePackageJson()), {
    private: true,
    engines: { deno: SCAFFOLD_DEFAULTS.DENO_VERSION },
  });
});

Deno.test('generateDenoJson emits detached Aspire telemetry task routes', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
  }));

  assertEquals(
    result.tasks['aspire:otel'],
    'deno run --allow-run --allow-env=NETSCRIPT_ASPIRE_CLI --allow-read .netscript/aspire-cli.ts otel',
  );
  assertEquals(
    result.tasks['aspire:export'],
    'deno run --allow-run --allow-env=NETSCRIPT_ASPIRE_CLI --allow-read .netscript/aspire-cli.ts export',
  );
});

Deno.test('generateAspireCliTaskRunner emits bare-first fallback and actionable failure', () => {
  const source = generateAspireCliTaskRunner();
  assertStringIncludes(
    source,
    "const forwardedArgs = rawForwardedArgs[0] === '--' ? rawForwardedArgs.slice(1) : rawForwardedArgs;",
  );
  assertStringIncludes(
    source,
    'primary = await runAspire([mode, ...forwardedArgs])',
  );
  assertStringIncludes(source, 'aspire command failed to start');
  assertStringIncludes(
    source,
    "if (hasOption(forwardedArgs, '--dashboard-url'))",
  );
  assertStringIncludes(source, 'arg === name || arg.startsWith(`${name}=`)');
  assertStringIncludes(source, "'--dashboard-url', dashboardUrl");
  assertStringIncludes(source, "import { AspirePsDashboardReader } from '@netscript/mcp';");
  assertStringIncludes(source, "appHostPath: 'aspire/apphost.mts'");
  assertEquals(
    formatAspireDashboardResolutionFailure('aspire ps exited 1'),
    'Dashboard URL resolution failed: aspire ps exited 1\n' +
      'Try: aspire otel <sub> <resource> --dashboard-url <url>\n' +
      'Try: aspire export --dashboard-url <url> -o <path>',
  );
});

Deno.test('generateDenoJson gives Aspire cold starts a configurable five-minute budget', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
  }));

  assertEquals(
    result.tasks['aspire:start'],
    'cd aspire && ASPIRE_CLI_START_TIMEOUT=300 aspire start',
  );
  assertEquals(
    result.tasks['aspire:start:isolated'],
    'cd aspire && ASPIRE_CLI_START_TIMEOUT=300 DcpPublisher__RandomizePorts=true aspire start --isolated',
  );
});

Deno.test('generateDenoJson scopes the minimum dependency age exception to NetScript packages', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
  }));
  const exclusions = result.minimumDependencyAge.exclude as string[];

  assertEquals(exclusions, [
    ...SCAFFOLD_JSR_RELEASE_PACKAGES.map((packageName) => `jsr:@netscript/${packageName}`),
  ]);
  assertEquals(new Set(exclusions).size, exclusions.length);
  assert(
    exclusions.every((specifier) => specifier.startsWith('jsr:@netscript/')),
  );
  // Do not append a version here. Deno's minimum-age matcher did not exempt exact specifiers,
  // causing every freshly published scaffold to fail dependency resolution for about 24 hours.
  assert(
    exclusions.every((specifier) => /^jsr:@netscript\/[^@]+$/.test(specifier)),
  );
  assert(!exclusions.some((specifier) => specifier.includes('@std/')));
});

Deno.test('generateDenoJson emits shared plugin service-context imports in JSR mode', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
  }));
  assertEquals(result.imports, {
    '@netscript/charts': netscriptJsrSpecifier('charts'),
    '@netscript/config': netscriptJsrSpecifier('config'),
    '@netscript/contracts': netscriptJsrSpecifier('contracts'),
    '@netscript/kv': netscriptJsrSpecifier('kv'),
    '@netscript/mcp': netscriptJsrSpecifier('mcp'),
    '@netscript/plugin': netscriptJsrSpecifier('plugin'),
  });
});

Deno.test('generateDenoJson maps @database/zod and @database/dto for the selected database engine', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'database/postgres'],
    importMode: 'jsr',
    dbEngines: ['postgres'],
  }));

  assertEquals(
    result.imports['@database/zod'],
    './database/postgres/spaces/app/dto.ts',
  );
  assertEquals(
    result.imports['@database/dto'],
    './database/postgres/spaces/app/dto.ts',
  );
});

Deno.test('generateDenoJson keeps generated database aliases in local mode', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'database/sqlite'],
    importMode: 'local',
    localBase: '../..',
    dbEngines: ['sqlite'],
  }));

  assertEquals(result.imports, {
    '@netscript/mcp': '../../packages/mcp/mod.ts',
    '@database/zod': './database/sqlite/spaces/app/dto.ts',
    '@database/dto': './database/sqlite/spaces/app/dto.ts',
  });
});

Deno.test('generateDenoJson keeps the same root-only shape in local mode', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'local',
    localBase: '../..',
  }));

  assertEquals(result.workspace, ['./contracts', './plugins', './aspire']);
  assertEquals(
    result.tasks.dev,
    'deno task --cwd apps/dashboard dev',
  );
  assertEquals(result.imports, {
    '@netscript/mcp': '../../packages/mcp/mod.ts',
  });
  assert(
    !('minimumDependencyAge' in result),
    'local root deno.json must not carry registry age policy',
  );
});

Deno.test('generateDenoJson omits ./aspire and sloppy-imports when noAspire is true', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
    noAspire: true,
  }));

  assertEquals(result.workspace, ['./contracts', './plugins']);
  assertEquals(result.unstable, ['raw-imports', 'kv']);
});

Deno.test('generateDenoJson maps the detached Aspire runner dependency in public modes', () => {
  const jsr = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'jsr',
  }));
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'local',
    localBase: '../..',
  }));
  assertEquals(jsr.imports['@netscript/mcp'], netscriptJsrSpecifier('mcp'));
  assertEquals(result.imports['@netscript/mcp'], '../../packages/mcp/mod.ts');
  assertStringIncludes(generateAspireCliTaskRunner(), "from '@netscript/mcp'");
});

Deno.test('generateDenoJson expands copied workspace packages in stable order', () => {
  const result = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts', 'plugins'],
    importMode: 'local',
    localBase: '../..',
    packagesAsWorkspaceMembers: true,
    dbEngines: ['mysql'],
  }));

  assertEquals(result.workspace.slice(0, 3), ['./contracts', './plugins', './aspire']);
  assertEquals(result.workspace.slice(3, 8), [
    './packages/ai',
    './packages/aspire',
    './packages/charts',
    './packages/cli',
    './packages/config',
  ]);
  assertEquals(
    result.workspace[result.workspace.length - 1],
    './packages/watchers',
  );
  assert(
    result.workspace.includes('./packages/database-drizzle-mysql'),
  );
});

Deno.test('generateNetScriptConfig emits the JSR import and stable section order', () => {
  const result = generateNetScriptConfig({
    name: 'test-project',
    importMode: 'jsr',
  });

  assert(
    !result.includes('// TODO: When @netscript packages are published to JSR'),
  );
  assertStringIncludes(
    result,
    "import { defineConfig } from '@netscript/config';",
  );
  assert(
    result.indexOf("import { defineConfig } from '@netscript/config';") <
      result.indexOf('export default defineConfig({'),
  );
  assert(
    result.indexOf('paths: {') < result.indexOf('logging: {') &&
      result.indexOf('logging: {') < result.indexOf('aspire: {'),
  );
  assertStringIncludes(result, "services: 'services'");
  assertStringIncludes(result, "apps: 'apps'");
  assertStringIncludes(result, "contracts: 'contracts'");
  assertStringIncludes(result, "plugins: 'plugins'");
  assertStringIncludes(result, "appHost: 'aspire/apphost.mts'");
});

Deno.test('generateNetScriptConfig switches to local imports without the JSR TODO banner', () => {
  const result = generateNetScriptConfig({
    name: 'test-project',
    importMode: 'local',
    localBase: '../..',
  });

  assertStringIncludes(
    result,
    "import { defineConfig } from '@netscript/config';",
  );
  assert(
    !result.includes('// TODO: When @netscript packages are published to JSR'),
  );
  assert(
    result.indexOf("import { defineConfig } from '@netscript/config';") <
      result.indexOf('export default defineConfig({'),
  );
});

Deno.test('generateReadme — TS AppHost with service + postgres', () => {
  const md = generateReadme({
    name: 'alpha-app',
    appName: 'dashboard',
    noAspire: false,
    serviceName: 'users',
    dbEngine: 'postgres',
  });
  assertStringIncludes(md, '# AlphaApp');
  assertStringIncludes(md, 'aspire restore');
  assertStringIncludes(md, 'aspire start');
  assertStringIncludes(md, 'deno task aspire:start');
  assertStringIncludes(md, 'deno install');
  assertStringIncludes(md, 'deno task deps:verify');
  assertStringIncludes(md, `Deno ${SCAFFOLD_DEFAULTS.DENO_VERSION}`);
  assertStringIncludes(md, 'deno/deno#35804');
  assertStringIncludes(md, 'ASPIRE_CLI_START_TIMEOUT');
  assertStringIncludes(md, '300 seconds');
  assertStringIncludes(md, 'deno task aspire:start:isolated');
  assertStringIncludes(md, 'deno task aspire:otel -- traces <resource>');
  assertStringIncludes(md, 'deno task aspire:export -- -o telemetry.zip');
  assertStringIncludes(md, 'aspire ps --format Json');
  assertStringIncludes(md, 'apphost.mts');
  assertStringIncludes(md, 'services/users');
  assertStringIncludes(md, 'PostgreSQL');
  assertStringIncludes(md, 'appsettings.json');
  assertStringIncludes(
    md,
    'deno run -A packages/cli/bin/netscript-dev.ts --help',
  );
  assertStringIncludes(md, 'deno run -A packages/cli/bin/netscript.ts --help');
  assertStringIncludes(
    md,
    'Use `packages/cli/bin/netscript-dev.ts` for local contributor workflows',
  );
  assertStringIncludes(
    md,
    'deno run -A packages/cli/bin/netscript-dev.ts db init --name init',
  );
  assertStringIncludes(
    md,
    'deno run -A packages/cli/bin/netscript-dev.ts db generate',
  );
  assertStringIncludes(
    md,
    'deno run -A packages/cli/bin/netscript-dev.ts db seed',
  );
  assertStringIncludes(
    md,
    'deno run -A packages/cli/bin/netscript-dev.ts db status',
  );
  assertStringIncludes(md, 'deploy-compose-ghcr.yml');
  assertStringIncludes(md, 'deploy-deno-deploy.yml');
  assertStringIncludes(md, 'deploy-bare-metal.yml');
  assertStringIncludes(
    md,
    '`development` first, then `staging`, then `production`',
  );
  assertStringIncludes(md, '--clear-cache');
  assertStringIncludes(md, '~/.aspire/deployments');
  assertStringIncludes(md, '`users.health.check` via `/api/rpc`');
  assertStringIncludes(
    md,
    '`NETSCRIPT_UNIFIED_SERVICES=users deno task --cwd apps/dashboard build`',
  );
  assert(
    !md.includes('dotnet run'),
    'TS AppHost README should not mention dotnet run',
  );
  assert(
    !md.includes('aspire run'),
    'TS AppHost README should not mention aspire run',
  );
});

Deno.test('generateReadme — no aspire points at app dev task', () => {
  const md = generateReadme({
    name: 'no-aspire-app',
    appName: 'dashboard',
    noAspire: true,
    dbEngine: 'none',
  });
  assertStringIncludes(md, 'deno task --cwd apps/dashboard dev');
  assert(!md.includes('NETSCRIPT_UNIFIED_SERVICES'));
  assert(
    !md.includes('aspire run'),
    'no-aspire README must not mention aspire run',
  );
  assert(
    !md.includes('dotnet run'),
    'no-aspire README must not mention dotnet run',
  );
  assert(
    !md.includes('appsettings.json'),
    'no-aspire README must not list appsettings.json',
  );
  assert(
    !md.includes('## Deployment CI'),
    'no-aspire README should not describe Aspire CI',
  );
  assert(!md.includes('aspire:otel'));
  assert(!md.includes('aspire:export'));
});

Deno.test('generateReadme — no aspire postgres asks for self-provisioning', () => {
  const md = generateReadme({
    name: 'no-aspire-app',
    appName: 'dashboard',
    noAspire: true,
    dbEngine: 'postgres',
  });
  assertStringIncludes(md, 'Primary database: **PostgreSQL**.');
  assertStringIncludes(md, 'Self-provision the database');
  assertStringIncludes(md, '`POSTGRES_URI` or `DATABASE_URL`');
  assert(!md.includes('Aspire orchestration layer provisions it'));
  assert(
    !md.includes('appsettings.json'),
    'no-aspire README must not mention appsettings.json',
  );
});

Deno.test('generateReadme — no aspire sqlite names its connection variable', () => {
  const md = generateReadme({
    name: 'no-aspire-app',
    appName: 'dashboard',
    noAspire: true,
    dbEngine: 'sqlite',
  });
  assertStringIncludes(md, '`SQLITE_URI` or `DATABASE_URL`');
});

Deno.test('generateReadme — sqlite gets non-persistent note', () => {
  const md = generateReadme({
    name: 'sqlite-app',
    appName: 'dashboard',
    noAspire: false,
    dbEngine: 'sqlite',
  });
  assertStringIncludes(md, 'SQLite');
  assertStringIncludes(md, 'Persistent: true');
});

Deno.test('generateReadme — mysql gets persistent-container note', () => {
  const md = generateReadme({
    name: 'mysql-app',
    appName: 'dashboard',
    noAspire: false,
    dbEngine: 'mysql',
  });
  assertStringIncludes(md, 'MySQL');
  assertStringIncludes(md, 'Persistent: false');
});

Deno.test('generated tsconfigs terminate upward lookup so a hostile parent cannot reach the project', () => {
  // #1016: a `tsconfig.json` anywhere above a generated project used to break `db generate` and
  // Vite SSR, because TypeScript walks upward until it finds one. The observed failure was a
  // parent config whose `extends` did not resolve — Prisma reported `File '<pkg>' not found.` and
  // Vite reported `failed to resolve "extends"` for an app component.
  //
  // The fix is a project boundary, so the assertion is on the boundary itself rather than on any
  // particular hostile parent. Reproducing the break needs a real toolchain, which is why this is
  // a unit test of the generated shape and not an E2E gate.
  const root = JSON.parse(generateTsConfig());
  assertEquals(
    root.files,
    [],
    'root tsconfig must claim no files: it exists to stop the upward walk, not to type-check Deno source',
  );

  const app = JSON.parse(generateAppTsConfig());
  assert(
    app.compilerOptions !== undefined,
    'app tsconfig must carry its own compilerOptions so Vite/Fresh never inherits from above',
  );
  assertEquals(
    app.extends,
    undefined,
    'app tsconfig must not extend anything: an extends chain is the exact mechanism #1016 broke on',
  );
});
