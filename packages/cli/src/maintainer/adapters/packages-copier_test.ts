import { assertEquals } from 'jsr:@std/assert@^1';
import { join } from '@std/path';
import { SCAFFOLD_WORKSPACE_PACKAGES } from '../../kernel/constants/scaffold/scaffold-workspace-packages.ts';
import { copyLocalPackages } from './packages-copier.ts';
import { copyPluginDirectory, copyWorkspaceDirectory } from './plugin-file-collector.ts';

// The fixture monorepo mirrors the real local-scaffold inventory, so a package added there is
// created here too instead of tripping the copier's missing-source check.
const LOCAL_PACKAGES: readonly string[] = SCAFFOLD_WORKSPACE_PACKAGES;

Deno.test('copyLocalPackages keeps mysql adapter engine-specific while resolving database imports', async () => {
  const sourceRoot = await Deno.makeTempDir();
  const targetPath = await Deno.makeTempDir();

  for (const packageName of [...LOCAL_PACKAGES, 'prisma-adapter-mysql']) {
    await writePackage(sourceRoot, packageName);
  }
  await writeSourceRootDenoJson(sourceRoot);
  await writeRootDenoJson(targetPath);

  await copyLocalPackages({
    sourceRoot: sourceRoot,
    targetPath,
    dbEngines: ['postgres'],
  });

  assertEquals(
    await exists(join(targetPath, 'packages/prisma-adapter-mysql')),
    false,
  );
  const databaseConfig = JSON.parse(
    await Deno.readTextFile(join(targetPath, 'packages/database/deno.json')),
  ) as { exports: Record<string, string>; imports?: Record<string, string> };
  assertEquals(databaseConfig.exports['./adapters/mysql'], undefined);
  assertEquals(
    databaseConfig.imports?.['@opentelemetry/api'],
    'npm:@opentelemetry/api@^1.9.0',
  );
  const sdkConfig = JSON.parse(
    await Deno.readTextFile(join(targetPath, 'packages/sdk/deno.json')),
  ) as { imports?: Record<string, string> };
  assertEquals(
    sdkConfig.imports?.['@orpc/client'],
    'npm:@orpc/client@^1.16.6',
  );
  assertEquals(
    await exists(
      join(targetPath, 'packages/database/adapters/mysql.adapter.ts'),
    ),
    false,
  );

  const rootConfig = JSON.parse(
    await Deno.readTextFile(join(targetPath, 'deno.json')),
  ) as {
    catalog?: Record<string, string>;
  };
  assertEquals(rootConfig.catalog?.['@opentelemetry/api'], '^1.9.0');
  assertEquals(
    await Deno.readTextFile(join(targetPath, '.netscript-source-root')),
    sourceRoot + '\n',
  );
});

Deno.test('copyLocalPackages copies mysql adapter only for mysql engine', async () => {
  const sourceRoot = await Deno.makeTempDir();
  const targetPath = await Deno.makeTempDir();

  for (const packageName of [...LOCAL_PACKAGES, 'prisma-adapter-mysql']) {
    await writePackage(sourceRoot, packageName);
  }
  await writeSourceRootDenoJson(sourceRoot);
  await writeRootDenoJson(targetPath);

  await copyLocalPackages({
    sourceRoot: sourceRoot,
    targetPath,
    dbEngines: ['mysql'],
  });

  assertEquals(
    await exists(join(targetPath, 'packages/prisma-adapter-mysql')),
    true,
  );
  const databaseConfig = JSON.parse(
    await Deno.readTextFile(join(targetPath, 'packages/database/deno.json')),
  ) as { exports: Record<string, string>; imports?: Record<string, string> };
  assertEquals(
    databaseConfig.exports['./adapters/mysql'],
    './adapters/mysql.adapter.ts',
  );
  assertEquals(
    databaseConfig.imports?.['@netscript/prisma-adapter-mysql'],
    undefined,
  );
  assertEquals(
    await exists(
      join(targetPath, 'packages/database/adapters/mysql.adapter.ts'),
    ),
    true,
  );

  const rootConfig = JSON.parse(
    await Deno.readTextFile(join(targetPath, 'deno.json')),
  ) as {
    workspace: string[];
  };
  assertEquals(
    rootConfig.workspace.includes('./packages/prisma-adapter-mysql'),
    true,
  );
});

async function writePackage(root: string, packageName: string): Promise<void> {
  const packageRoot = join(root, 'packages', packageName);
  await Deno.mkdir(packageRoot, { recursive: true });
  await Deno.writeTextFile(join(packageRoot, 'mod.ts'), 'export {};\n');
  if (packageName === 'database') {
    await Deno.mkdir(join(packageRoot, 'adapters'), { recursive: true });
    await Deno.writeTextFile(
      join(packageRoot, 'adapters/mysql.adapter.ts'),
      'export {};\n',
    );
    await Deno.writeTextFile(
      join(packageRoot, 'deno.json'),
      JSON.stringify({
        name: '@netscript/database',
        exports: {
          '.': './mod.ts',
          './adapters/mysql': './adapters/mysql.adapter.ts',
        },
        imports: {
          '@opentelemetry/api': 'catalog:',
        },
      }) + '\n',
    );
    return;
  }

  if (packageName === 'sdk') {
    await Deno.writeTextFile(
      join(packageRoot, 'package.json'),
      JSON.stringify({
        dependencies: {
          '@orpc/client': 'catalog:',
        },
      }) + '\n',
    );
  }

  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    JSON.stringify({
      name: `@netscript/${packageName}`,
      imports: {},
    }) + '\n',
  );
}

async function writeSourceRootDenoJson(sourceRoot: string): Promise<void> {
  await Deno.writeTextFile(
    join(sourceRoot, 'deno.json'),
    JSON.stringify({
      catalog: {
        '@opentelemetry/api': '^1.9.0',
        '@orpc/client': '^1.16.6',
      },
    }) + '\n',
  );
}

async function writeRootDenoJson(targetPath: string): Promise<void> {
  await Deno.writeTextFile(
    join(targetPath, 'deno.json'),
    JSON.stringify({
      workspace: ['./packages/database'],
    }) + '\n',
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return false;
    }
    throw error;
  }
}

Deno.test('local package, plugin and workspace copies omit only exact Fresh build directories', async () => {
  const root = await Deno.makeTempDir();
  const sourceRoot = join(root, 'source');
  const targetPath = join(root, 'target');
  try {
    await Deno.mkdir(targetPath);
    await Deno.mkdir(sourceRoot);
    await writeRootDenoJson(targetPath);
    await writeSourceRootDenoJson(sourceRoot);
    for (const name of LOCAL_PACKAGES) await writePackage(sourceRoot, name);
    const sources = ['packages/fresh-runtime', 'plugins/streams', 'apps/web'];
    for (const source of sources) {
      for (const dir of ['_fresh', '.output', '.output-preview']) {
        const path = join(sourceRoot, source, 'nested', dir);
        await Deno.mkdir(path, { recursive: true });
        await Deno.writeTextFile(join(path, 'index.js'), 'export {};');
      }
    }
    await copyLocalPackages({ sourceRoot, targetPath });
    await copyPluginDirectory(sourceRoot, targetPath, 'streams', false);
    await copyWorkspaceDirectory(sourceRoot, targetPath, 'apps/web', false);
    for (const source of sources) {
      const nested = join(targetPath, source, 'nested');
      assertEquals(await exists(join(nested, '.output-preview/index.js')), true, source);
      assertEquals(await exists(join(nested, '.output')), false, source);
      assertEquals(await exists(join(nested, '_fresh')), false, source);
    }
    assertEquals(await exists(join(targetPath, 'packages/fresh-runtime/deno.json')), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
