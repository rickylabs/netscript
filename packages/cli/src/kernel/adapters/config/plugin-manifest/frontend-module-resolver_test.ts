import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { join } from '@std/path';
import type { ProcessPort } from '../../../ports/process-port.ts';
import type { DeclaredFrontendPointer } from '../../../application/plugin/frontend-handshake.ts';
import {
  frontendProbePermissionFlags,
  probeFrontendHandshakes,
} from './frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from './frontend-module-resolver.ts';

const VALID = "export default [{ contract: { family: 'app', major: 1 } }];\n";
const COMMA = 'Deno permission lists cannot contain a comma';

function declared(source: string, exportPath = './frontend'): DeclaredFrontendPointer {
  return {
    installationId: 'crons',
    packageName: '@acme/plugin-crons',
    manifestPath: '',
    pointer: { export: exportPath, framework: 'fresh' },
    installation: {
      installationId: 'crons',
      mountId: 'crons',
      packageName: '@acme/plugin-crons',
      version: '1.2.3',
      source,
    },
  };
}

/** A real temporary root holding one local package at `vendor/<name>`. */
async function withPackage(
  run: (root: string, packageRoot: string) => Promise<void>,
  name = 'crons',
): Promise<void> {
  const root = await Deno.realPath(
    await Deno.makeTempDir({ prefix: 'netscript-frontend-resolver-' }),
  );
  try {
    const packageRoot = join(root, 'vendor', name);
    await Deno.mkdir(packageRoot, { recursive: true });
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), VALID);
    await Deno.writeTextFile(
      join(packageRoot, 'deno.json'),
      JSON.stringify({ name: '@acme/plugin-crons', exports: { './frontend': './frontend.ts' } }),
    );
    await run(root, packageRoot);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function resolveError(root: string, packageRoot: string, exportPath?: string) {
  const target = await resolveInstalledFrontendModule(root, declared(packageRoot, exportPath));
  assert('error' in target, JSON.stringify(target));
  return target.error;
}

Deno.test('a JSR installation resolves to the exact version-bound export specifier', async () => {
  assertEquals(
    await resolveInstalledFrontendModule('/project', declared('jsr:@acme/plugin-crons@1.2.3')),
    { specifier: 'jsr:@acme/plugin-crons@1.2.3/frontend' },
  );
  assertEquals(
    await resolveInstalledFrontendModule(
      '/project',
      declared('jsr:@acme/plugin-crons@1.2.3', './ui/panels'),
    ),
    { specifier: 'jsr:@acme/plugin-crons@1.2.3/ui/panels' },
  );
  const unbound = await resolveInstalledFrontendModule(
    '/project',
    declared('jsr:@acme/plugin-crons@^1'),
  );
  assert('error' in unbound);
});

Deno.test('a local export that resolves through a symlink outside the package root is rejected', async () => {
  await withPackage(async (root, pkg) => {
    const outside = join(root, 'outside.ts');
    await Deno.writeTextFile(outside, VALID);
    await Deno.remove(join(pkg, 'frontend.ts'));
    await Deno.symlink(outside, join(pkg, 'frontend.ts'));
    assertStringIncludes(
      await resolveError(root, pkg),
      `resolves to ${outside}, outside the installed package root ${pkg}`,
    );
  });
});

Deno.test('a recorded local root that now resolves elsewhere is rejected', async () => {
  await withPackage(async (root, pkg) => {
    const moved = join(root, 'vendor', 'moved');
    await Deno.rename(pkg, moved);
    await Deno.symlink(moved, pkg);
    assertStringIncludes(await resolveError(root, pkg), `now resolves to ${moved}`);
  });
});

Deno.test('a local package must declare the export in a regular deno.json', async () => {
  await withPackage(async (root, pkg) => {
    assertStringIncludes(
      await resolveError(root, pkg, './ui'),
      'does not export ./ui in deno.json',
    );
    const config = join(pkg, 'deno.json');
    const elsewhere = join(root, 'elsewhere.json');
    await Deno.rename(config, elsewhere);
    assertStringIncludes(await resolveError(root, pkg), 'has no deno.json declaring its exports');
    await Deno.symlink(elsewhere, config);
    assertStringIncludes(await resolveError(root, pkg), 'is not a regular file');
  });
});

Deno.test('a local export that names a directory inside the package root is rejected', async () => {
  await withPackage(async (root, pkg) => {
    await Deno.remove(join(pkg, 'frontend.ts'));
    await Deno.mkdir(join(pkg, 'frontend.ts'));
    assertStringIncludes(
      await resolveError(root, pkg),
      `Export ./frontend resolves to ${join(pkg, 'frontend.ts')}, which is not a regular file`,
    );
  });
});

Deno.test({
  name: 'a local export that names a FIFO inside the package root is rejected',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    await withPackage(async (root, pkg) => {
      await Deno.remove(join(pkg, 'frontend.ts'));
      const made = await new Deno.Command('mkfifo', { args: [join(pkg, 'frontend.ts')] }).output();
      assert(made.success, new TextDecoder().decode(made.stderr));
      assertStringIncludes(
        await resolveError(root, pkg),
        `Export ./frontend resolves to ${join(pkg, 'frontend.ts')}, which is not a regular file`,
      );
    });
  },
});

// Deno splits a permission list on commas: `--allow-read=<base>/pkg,/etc` would grant `/etc`.
for (const name of [join('crons,', 'etc'), 'crons,..', 'crons,v1', 'crons,']) {
  Deno.test(`a local package root containing a comma is refused (${name})`, async () => {
    await withPackage(async (root, pkg) => {
      assertStringIncludes(
        await resolveError(root, pkg),
        `Cannot scope frontend module read permission to ${pkg}: ${COMMA}.`,
      );
    }, name);
  });
}

Deno.test('probe permission flags deny reads for JSR and refuse a comma in a granted root', async () => {
  const jsrFlags = frontendProbePermissionFlags();
  assertEquals(jsrFlags.filter((flag) => flag.startsWith('--allow-')), []);
  assert(jsrFlags.includes('--deny-read'));
  for (const readRoot of ['/srv/pkg,/etc', '/srv/pkg,..', '/srv/pkg,v1']) {
    assertThrows(() => frontendProbePermissionFlags(readRoot), Error, COMMA);
    const calls: (readonly string[])[] = [];
    const process: ProcessPort = {
      exec: (_command, args) => {
        calls.push(args);
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
    };
    const target = { specifier: 'file:///srv/frontend.ts', readRoot };
    assertEquals(await probeFrontendHandshakes('/project', target, process), {
      status: 'failed',
      message: `Cannot scope frontend module read permission to ${readRoot}: ${COMMA}.`,
    });
    assertEquals(calls, []);
  }
});

Deno.test('a local export deleted after its real path resolves is an error, not a throw', async () => {
  await withPackage(async (root, pkg) => {
    const modulePath = join(pkg, 'frontend.ts');
    const lstat = Deno.lstat;
    // Simulate a concurrent delete between the containment check and the file-type check.
    Deno.lstat = (path) =>
      path === modulePath
        ? Promise.reject(new Deno.errors.NotFound(`No such file or directory: ${path}`))
        : lstat(path);
    try {
      assertStringIncludes(
        await resolveError(root, pkg),
        `Export ./frontend resolves to ${modulePath}, which no longer exists.`,
      );
    } finally {
      Deno.lstat = lstat;
    }
  });
});
