import { assert, assertEquals } from '@std/assert';
import { join } from '@std/path';
import {
  defineConfigAsync,
  findWorkspaceRoot,
  getEnv,
  getMode,
  hasEnv,
  loadConfig,
} from '../mod.ts';

function withSimulatedRuntime<T>(
  runtime: {
    userAgent: string;
    process: {
      versions: Record<string, string | undefined>;
      env: Record<string, string | undefined>;
      argv?: string[];
    };
  },
  fn: () => Promise<T> | T,
): Promise<T> {
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  const replace = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { configurable: true, value });

  return (async () => {
    try {
      Reflect.deleteProperty(globalThis, 'Deno');
      Reflect.deleteProperty(globalThis, 'window');
      replace('navigator', { userAgent: runtime.userAgent });
      replace('process', runtime.process);
      return await fn();
    } finally {
      for (const key of ['Deno', 'process', 'navigator', 'window'] as const) {
        if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  })();
}

Deno.test('@netscript/config env and defineConfigAsync work under Bun and Node runtimes without Deno', async () => {
  for (
    const host of [
      {
        userAgent: 'Bun/1.5.0',
        process: {
          versions: { bun: '1.5.0', node: '24.0.0' },
          env: {
            NODE_ENV: 'production',
            PORT: '4321',
            FEATURE_FLAG: 'true',
          },
          argv: ['bun', 'server.mjs', 'serve'],
        },
      },
      {
        userAgent: 'Node.js/24',
        process: {
          versions: { node: '24.24.0' },
          env: {
            DENO_ENV: 'test',
            PORT: '8080',
            FEATURE_FLAG: 'false',
          },
          argv: ['node', 'server.mjs', 'build'],
        },
      },
    ]
  ) {
    await withSimulatedRuntime(host, async () => {
      assertEquals(hasEnv('PORT'), true);
      assertEquals(hasEnv('MISSING_VAR_XYZ'), false);
      assertEquals(
        getEnv('PORT', { type: 'number', default: 3000 }),
        Number(host.process.env.PORT),
      );
      assertEquals(
        getEnv('FEATURE_FLAG', { type: 'boolean', default: false }),
        host.process.env.FEATURE_FLAG === 'true',
      );
      assertEquals(
        getMode(),
        host.process.env.DENO_ENV === 'test' ? 'test' : 'production',
      );

      let seenCommand = '';
      const resolver = defineConfigAsync(({ command }) => {
        seenCommand = command;
        return { name: 'multi-runtime-app', databases: { config: [] } };
      });
      const cfg = await resolver();
      assertEquals(cfg.name, 'multi-runtime-app');
      assertEquals(seenCommand, host.process.argv[2]);
    });
  }
});

Deno.test('@netscript/config findWorkspaceRoot and loadConfig resolve via node:fs/promises and file URLs', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'ns-config-runtime-' });
  const appDir = join(dir, 'apps', 'web');
  try {
    await Deno.mkdir(appDir, { recursive: true });
    await Deno.writeTextFile(join(dir, 'deno.json'), JSON.stringify({ workspace: ['./apps/*'] }));
    await Deno.writeTextFile(
      join(dir, 'netscript.config.mjs'),
      "export default { name: 'cross-runtime-cfg', databases: { config: [] } };\n",
    );

    const root = await findWorkspaceRoot(appDir);
    assertEquals(root, dir);
    const loaded = await loadConfig({ cwd: dir });
    assert(loaded.name === 'cross-runtime-cfg');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
