import { assertEquals, assertRejects } from '@std/assert';
import { join } from '@std/path';
import { loadConfig } from '@netscript/config';
import { loadDeployConfig } from '../../../../kernel/adapters/config/deploy-config/deploy-config.ts';
import { buildVitePrebuildEnvironment, runAppPrebuilds } from './build-windows-prebuild.ts';

Deno.test('deploy prebuild emits Aspire-normalized browser keys', () => {
  const env = buildVitePrebuildEnvironment(
    {
      'sagas-api': { port: 7101 },
      'orders.api': { port: 7102 },
    },
    {
      'workers.api/v2': { enabled: true, port: 7201 },
      'disabled-api': { enabled: false, port: 7202 },
    },
  );

  assertEquals(env, {
    VITE_services__sagas_api__http__0: 'http://localhost:7101',
    VITE_SAGAS_API_URL: 'http://localhost:7101',
    VITE_services__orders_api__http__0: 'http://localhost:7102',
    VITE_ORDERS_API_URL: 'http://localhost:7102',
    VITE_services__workers_api_v2__http__0: 'http://localhost:7201',
    VITE_WORKERS_API_V2_URL: 'http://localhost:7201',
  });
});

Deno.test('prebuild honors skip by exact name while building the sibling Nitro app', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, 'netscript.config.ts'),
      "export default {name:'acme',databases:{config:[]}};",
    );
    const apps = {
      web: { Entrypoint: './.output/server/index.mjs' },
      'web-admin': { Entrypoint: '.output/server/index.mjs' },
    };
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        ConnectionStrings: {
          netscript: 'postgres://localhost/inventory',
          garnet: 'redis://localhost:6379',
        },
        NetScript: { Apps: apps },
      }),
    );
    for (const name of Object.keys(apps)) {
      const dir = join(root, 'apps', name);
      await Deno.mkdir(dir, { recursive: true });
      await Deno.writeTextFile(
        join(dir, 'deno.json'),
        JSON.stringify({ tasks: { build: 'deno run --allow-env --allow-write build.ts' } }),
      );
      await Deno.writeTextFile(
        join(dir, 'build.ts'),
        "await Deno.writeTextFile('preset.txt', Deno.env.get('NITRO_PRESET') ?? '');",
      );
    }
    const config = await loadDeployConfig({
      projectRoot: root,
      quiet: true,
      loadNetScriptConfig: loadConfig,
    });
    assertEquals(
      await runAppPrebuilds(
        config,
        { deployDir: root, skipServices: ['web'] },
        root,
        performance.now(),
      ),
      null,
    );
    assertEquals(await Deno.readTextFile(join(root, 'apps/web-admin/preset.txt')), 'deno-server');
    await assertRejects(() => Deno.stat(join(root, 'apps/web/preset.txt')), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
