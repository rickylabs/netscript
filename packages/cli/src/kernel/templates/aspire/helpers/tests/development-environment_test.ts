/** The generated AppHost names the environment of its backends only in a local run. */
import { assertEquals } from '@std/assert';
import { join, toFileUrl } from '@std/path';
import type { NetScriptConfig } from '@netscript/aspire/types';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../application/registries/template-registry.ts';
import { writeGeneratedHelperFixture } from './generated-helper-fixture.ts';
import {
  EMPTY_CONFIG,
  MINIMAL_BACKGROUND,
  MINIMAL_PLUGIN,
  MINIMAL_SERVICE,
} from './generators-test-support.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();

type Given = Readonly<{
  runMode: boolean;
  development: boolean;
  shell?: string;
  declared?: Partial<Record<'Environment' | 'Env', Record<string, string>>>;
}>;

/** Run the generated AppHost and return the `NETSCRIPT_ENV` that each backend gets. */
async function environments(given: Given): Promise<Record<string, string | undefined>> {
  const root = await Deno.makeTempDir();
  const before = Deno.env.get('NETSCRIPT_ENV');
  try {
    const config: NetScriptConfig = {
      ...EMPTY_CONFIG,
      Services: { orders: { ...MINIMAL_SERVICE, ...given.declared } },
      Plugins: { 'workers-api': { ...MINIMAL_PLUGIN, ...given.declared } },
      BackgroundProcessors: { workers: MINIMAL_BACKGROUND },
    };
    await writeGeneratedHelperFixture(root, config);
    const seen: Record<string, string | undefined> = {};
    const kinds = {
      Services: 'orders',
      Plugins: 'workers-api',
      BackgroundProcessors: 'workers',
      Apps: 'web',
    };
    const file = (name: string, text: string) =>
      Deno.writeTextFile(join(root, '.helpers', name), text);
    // The order of the calls and the environment are real, the resources are not.
    await file('installation-secret.mts', 'export async function registerInstallationSecret() {}');
    await file('configure-dashboard.mts', 'export function configureDashboard() {}');
    await file('register-infrastructure.mts', 'export const registerInfrastructure = () => ({});');
    await file('db-cli-mode.mts', 'export const tryHandleDbCliMode = () => false;');
    await file('register-tools.mts', 'export function registerTools() {}');
    for (
      const [name, kind, more] of [
        ['services', 'Services', 'export function wireServiceReferences() {}'],
        ['plugins', 'Plugins', ''],
        ['background', 'BackgroundProcessors', ''],
        ['apps', 'Apps', ''],
      ] as const
    ) {
      await file(
        `register-${name}.mts`,
        `export const register${kind} = (builder) => builder.resources('${kinds[kind]}');\n${more}`,
      );
    }
    const configPath = join(root, 'config.json');
    await Deno.writeTextFile(configPath, JSON.stringify({ NetScript: config }));
    if (given.shell === undefined) Deno.env.delete('NETSCRIPT_ENV');
    else Deno.env.set('NETSCRIPT_ENV', given.shell);
    const { createNetScriptAppHost } = await import(
      toFileUrl(join(root, '.helpers/index.mts')).href
    );
    await createNetScriptAppHost({
      appHostDirectory: () => Promise.resolve(join(root, 'aspire')),
      executionContext: () => ({ isRunMode: () => Promise.resolve(given.runMode) }),
      environment: () => ({ isDevelopment: () => Promise.resolve(given.development) }),
      resources(name: string) {
        seen[name] = undefined;
        const resource = {
          withEnvironment(key: string, value: string) {
            if (key === 'NETSCRIPT_ENV') seen[name] = value;
            return Promise.resolve(resource);
          },
        };
        return new Map([[name, resource]]);
      },
    }, configPath);
    return seen;
  } finally {
    if (before === undefined) Deno.env.delete('NETSCRIPT_ENV');
    else Deno.env.set('NETSCRIPT_ENV', before);
    await Deno.remove(root, { recursive: true });
  }
}

const none = { orders: undefined, 'workers-api': undefined, workers: undefined, web: undefined };

Deno.test('a local run names the environment of each backend', async () => {
  assertEquals(await environments({ runMode: true, development: true }), {
    orders: 'development',
    'workers-api': 'development',
    workers: 'development',
    web: undefined,
  });
});

Deno.test('publish output and another Aspire environment carry no name', async () => {
  assertEquals(await environments({ runMode: false, development: true }), none);
  assertEquals(await environments({ runMode: false, development: false }), none);
  assertEquals(await environments({ runMode: true, development: false }), none);
});

Deno.test('a name from the shell or from appsettings.json wins', async () => {
  const run = { runMode: true, development: true };
  assertEquals(await environments({ ...run, shell: 'production' }), {
    ...none,
    orders: 'production',
    'workers-api': 'production',
    workers: 'production',
  });
  for (const key of ['Environment', 'Env'] as const) {
    const declared = { [key]: { NETSCRIPT_ENV: 'staging' } };
    // The registration of the entry sets a declared value.
    assertEquals(await environments({ ...run, declared }), { ...none, workers: 'development' });
  }
});
