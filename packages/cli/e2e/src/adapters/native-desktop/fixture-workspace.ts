import { copy } from '@std/fs';
import { join, resolve, toFileUrl } from '@std/path';

/** Prepared version-specific desktop fixture. */
export interface PreparedDesktopFixture {
  readonly root: string;
  readonly version: string;
}

function localModule(repoRoot: string, path: string): string {
  return toFileUrl(resolve(repoRoot, path)).href;
}

/** Copy and version the checked-in fixture without mutating source files. */
export async function prepareDesktopFixture(
  repoRoot: string,
  destination: string,
  version: string,
): Promise<PreparedDesktopFixture> {
  const source = join(repoRoot, 'packages', 'cli', 'e2e', 'fixtures', 'desktop-native');
  await copy(source, destination, { overwrite: true });

  const denoPath = join(destination, 'deno.json');
  const config = JSON.parse(await Deno.readTextFile(denoPath)) as Record<string, unknown>;
  const rootConfig = JSON.parse(
    await Deno.readTextFile(join(repoRoot, 'deno.json')),
  ) as Record<string, unknown>;
  config.version = version;
  config.workspace = [];
  config.catalog = rootConfig.catalog;
  // Retain the fixture's frozen reference lock in every staged scratch workspace.
  config.lock = { path: 'deno.lock', frozen: true };
  config.imports = {
    '@netscript/fresh/desktop': localModule(repoRoot, 'packages/fresh/src/runtime/desktop/mod.ts'),
    '@netscript/sdk/auto-update': localModule(repoRoot, 'packages/sdk/src/auto-update/mod.ts'),
    '@netscript/sdk/desktop': localModule(repoRoot, 'packages/sdk/src/desktop/mod.ts'),
    '@netscript/telemetry': localModule(repoRoot, 'packages/telemetry/mod.ts'),
    '@netscript/cli/desktop-release-signing': localModule(
      repoRoot,
      'packages/cli/src/public/features/deploy/target/desktop/release/sign-release.ts',
    ),
    '@opentelemetry/api': 'npm:@opentelemetry/api@^1.10.0',
    '@orpc/client': 'npm:@orpc/client@2.0.0-beta.55',
    '@orpc/contract': 'npm:@orpc/contract@2.0.0-beta.55',
    '@orpc/server': 'npm:@orpc/server@2.0.0-beta.55',
    '@orpc/shared': 'npm:@orpc/shared@2.0.0-beta.55',
    '@std/assert': 'jsr:@std/assert@^1',
    '@std/path': 'jsr:@std/path@^1',
    zod: 'npm:zod@^4.6.7',
  };
  await Deno.writeTextFile(denoPath, `${JSON.stringify(config, null, 2)}\n`);

  const contractPath = join(destination, 'tests', 'fixture-contract.ts');
  const contract = await Deno.readTextFile(contractPath);
  await Deno.writeTextFile(
    contractPath,
    contract.replace(
      '../../../../src/public/features/deploy/target/desktop/release/sign-release.ts',
      '@netscript/cli/desktop-release-signing',
    ),
  );

  const appSettingsPath = join(destination, 'dotnet', 'AppHost', 'appsettings.json');
  const appSettings = JSON.parse(await Deno.readTextFile(appSettingsPath)) as Record<
    string,
    unknown
  >;
  const netScript = appSettings.NetScript as Record<string, unknown>;
  netScript.Version = version;
  await Deno.writeTextFile(appSettingsPath, `${JSON.stringify(appSettings, null, 2)}\n`);

  const constantsPath = join(destination, 'src', 'constants.ts');
  const constants = await Deno.readTextFile(constantsPath);
  await Deno.writeTextFile(
    constantsPath,
    constants.replace(
      /export const FIXTURE_VERSION = '[^']+';/,
      `export const FIXTURE_VERSION = '${version}';`,
    ),
  );
  return { root: destination, version };
}
