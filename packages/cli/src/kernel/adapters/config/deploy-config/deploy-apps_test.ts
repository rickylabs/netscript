import { assert, assertEquals } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { loadConfig } from '@netscript/config';
import { generateAppDenoJson } from '../../templates/app/generate-app-deno-json.ts';
import { extractCompileTargets } from '../../deploy/compile/compile-targets.ts';
import { loadDeployConfig } from './deploy-config.ts';

const cli = fromFileUrl(new URL('../../../../../bin/netscript.ts', import.meta.url));

async function inspect(root: string) {
  // Supply external inventory instead of probing the host's container runtime.
  const before = [
    Deno.env.get('ConnectionStrings__netscript'),
    Deno.env.get('ConnectionStrings__garnet'),
  ];
  Deno.env.set('ConnectionStrings__netscript', 'postgres://localhost/inventory');
  Deno.env.set('ConnectionStrings__garnet', 'redis://localhost:6379');
  try {
    return await loadDeployConfig({
      projectRoot: root,
      quiet: true,
      loadNetScriptConfig: loadConfig,
    });
  } finally {
    for (
      const [i, key] of ['ConnectionStrings__netscript', 'ConnectionStrings__garnet'].entries()
    ) {
      const value = before[i];
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
}

for (const aspire of [true, false]) {
  Deno.test(`public JSR init resolves a Nitro deploy target with aspire=${aspire}`, async () => {
    const dir = await Deno.makeTempDir();
    try {
      const init = await new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--frozen',
          '-A',
          cli,
          'init',
          'acme',
          '--path',
          dir,
          '--app-name',
          'web',
          '--db',
          'none',
          '--no-git',
          '--editor',
          'none',
          '--ci',
          '--yes',
          ...(aspire ? [] : ['--no-aspire']),
        ],
      }).output();
      assert(init.success, new TextDecoder().decode(init.stderr));
      const root = join(dir, 'acme');
      const manifest = JSON.parse(await Deno.readTextFile(join(root, 'apps/web/deno.json')));
      assert(manifest.imports['@netscript/fresh'].startsWith('jsr:@netscript/fresh@'));
      assertEquals(manifest.imports['@netscript/fresh/vite'], undefined);
      const settings = JSON.parse(await Deno.readTextFile(join(root, 'appsettings.json')));
      assertEquals(Boolean(settings.NetScript.Apps?.web), aspire);
      const config = await inspect(root);
      assertEquals(Object.keys(config.apps), ['web']);
      assertEquals(config.apps.web.prebuild, 'build');
      const targets = extractCompileTargets(config).filter((target) => target.type === 'app');
      assertEquals(targets.length, 1);
      const output = join('apps/web', '.output');
      assertEquals(targets[0].entrypoint, join(output, 'server/index.mjs'));
      assertEquals(targets[0].include, [
        join(output, 'server'),
        join(output, 'public'),
        join(output, 'THIRD_PARTY_NOTICES.md'),
      ]);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  });
}

async function freshMember(root: string, dir: string, importMode: 'local' | 'jsr' = 'jsr') {
  await Deno.mkdir(join(root, dir), { recursive: true });
  await Deno.writeTextFile(
    join(root, dir, 'deno.json'),
    generateAppDenoJson({
      projectName: 'acme',
      appName: 'web',
      importMode,
      localBase: '../../packages',
    }),
  );
}

for (const enabled of [true, false]) {
  Deno.test(`explicit workspace path owns the logical app even when enabled=${enabled}`, async () => {
    const root = await Deno.makeTempDir();
    try {
      await freshMember(root, 'apps/web', 'local');
      await Deno.writeTextFile(
        join(root, 'deno.json'),
        JSON.stringify({ workspace: ['./apps/web'] }),
      );
      await Deno.writeTextFile(
        join(root, 'netscript.config.ts'),
        "export default {name:'acme',databases:{config:[]}};",
      );
      await Deno.writeTextFile(
        join(root, 'appsettings.json'),
        JSON.stringify({
          NetScript: {
            Apps: {
              frontend: { Workdir: '.\\apps\\other\\..\\web', Enabled: enabled, Port: 8123 },
            },
          },
        }),
      );
      const config = await inspect(root);
      assertEquals(Object.keys(config.apps), enabled ? ['frontend'] : []);
      if (enabled) {
        assertEquals(config.apps.frontend.port, 8123);
        assertEquals(config.apps.frontend.prebuild, 'build');
        assertEquals(
          extractCompileTargets(config).find((t) => t.type === 'app')?.entrypoint,
          join('apps/web', '.output/server/index.mjs'),
        );
      }
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  });
}

Deno.test('declared config and settings paths work without a workspace array', async () => {
  const root = await Deno.makeTempDir();
  try {
    for (const dir of ['fronts/web', 'sites/shop', 'catalog/store']) await freshMember(root, dir);
    await Deno.writeTextFile(
      join(root, 'netscript.config.ts'),
      "export default {name:'acme',databases:{config:[]},paths:{apps:'catalog'},apps:{portal:{workdir:'fronts/web',port:8181}}};",
    );
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          Apps: {
            sales: { Workdir: 'sites/shop' },
            store: {},
            dotted: { Entrypoint: './.output/server/index.mjs' },
            nested: { Entrypoint: 'release/.output/server/index.mjs' },
          },
        },
      }),
    );
    const config = await inspect(root);
    const nested = extractCompileTargets(config).find((target) => target.name === 'nested');
    const prefix = join('catalog', 'nested', 'release', '.output');
    assertEquals(nested?.include, [
      join(prefix, 'server'),
      join(prefix, 'public'),
      join(prefix, 'THIRD_PARTY_NOTICES.md'),
    ]);
    for (const key of ['portal', 'sales', 'store', 'dotted']) {
      assertEquals(config.apps[key]?.prebuild, 'build', key);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
