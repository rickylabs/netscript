import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import {
  executeTransactionalReplaceSet,
  ReplaceSetSwapError,
  ReplaceSetTypeCheckError,
  resolvePluginSubpathSpecifier,
} from './mod.ts';

async function withTempProject(
  fn: (projectRoot: string, outsideDir: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-replace-set-' });
  const projectRoot = join(root, 'project');
  const outsideDir = join(root, 'outside');
  await Deno.mkdir(projectRoot, { recursive: true });
  await Deno.mkdir(outsideDir, { recursive: true });
  await Deno.writeTextFile(join(projectRoot, 'deno.json'), '{}\n');
  try {
    await fn(projectRoot, outsideDir);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
}

async function snapshotDir(dir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  try {
    const names: string[] = [];
    for await (const entry of Deno.readDir(dir)) {
      if (entry.isFile) names.push(entry.name);
    }
    names.sort();
    for (const name of names) {
      result[name] = await Deno.readTextFile(join(dir, name));
    }
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return {};
    throw error;
  }
  return result;
}

Deno.test('replace-set: stages, runs real deno check, swaps atomically, and skips byte-identical writes', async () => {
  await withTempProject(async (projectRoot) => {
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const files = [
      { name: 'registry.ts', content: 'export const entries: readonly string[] = ["alpha"];\n' },
      { name: 'registry.check.ts', content: "import './registry.ts';\nexport {};\n" },
    ];

    const first = await executeTransactionalReplaceSet(
      {
        projectRoot,
        family: 'app',
        targetDir: '.netscript/generated/app',
        checkFileName: 'registry.check.ts',
        files,
      },
      { fs, process },
    );
    assertEquals(first.outcome, 'written');
    assertEquals(first.files, [
      '.netscript/generated/app/registry.check.ts',
      '.netscript/generated/app/registry.ts',
    ]);
    assertEquals(
      await snapshotDir(join(projectRoot, '.netscript/generated/app')),
      {
        'registry.check.ts': "import './registry.ts';\nexport {};\n",
        'registry.ts': 'export const entries: readonly string[] = ["alpha"];\n',
      },
    );

    // Verify unchanged inputs skip swap & preserve live file mtimes without renaming.
    const liveFile = join(projectRoot, '.netscript/generated/app/registry.ts');
    const pastTime = new Date(Date.now() - 60_000);
    await Deno.utime(liveFile, pastTime, pastTime);
    const mtimeBefore = (await Deno.stat(liveFile)).mtime?.getTime();

    let renameCalls = 0;
    const second = await executeTransactionalReplaceSet(
      {
        projectRoot,
        family: 'app',
        targetDir: '.netscript/generated/app',
        checkFileName: 'registry.check.ts',
        files: [...files].reverse(),
      },
      {
        fs,
        process,
        fileOps: {
          rename: async (oldPath, newPath) => {
            renameCalls += 1;
            await Deno.rename(oldPath, newPath);
          },
        },
      },
    );
    assertEquals(second.outcome, 'unchanged');
    assertEquals(renameCalls, 0);
    assertEquals((await Deno.stat(liveFile)).mtime?.getTime(), mtimeBefore);
  });
});

Deno.test('replace-set: staged deno check failure preserves previous live set untouched with real diagnostic', async () => {
  await withTempProject(async (projectRoot) => {
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, '.netscript/generated/app');

    await executeTransactionalReplaceSet(
      {
        projectRoot,
        family: 'app',
        targetDir: '.netscript/generated/app',
        checkFileName: 'registry.check.ts',
        files: [
          { name: 'registry.ts', content: 'export const version: number = 1;\n' },
          { name: 'registry.check.ts', content: "import './registry.ts';\nexport {};\n" },
        ],
      },
      { fs, process },
    );
    const v1Snapshot = await snapshotDir(targetDir);

    const err = await assertRejects(
      () =>
        executeTransactionalReplaceSet(
          {
            projectRoot,
            family: 'app',
            targetDir: '.netscript/generated/app',
            checkFileName: 'registry.check.ts',
            files: [
              { name: 'registry.ts', content: 'export const version: number = "not-a-number";\n' },
              { name: 'registry.check.ts', content: "import './registry.ts';\nexport {};\n" },
            ],
          },
          { fs, process },
        ),
      ReplaceSetTypeCheckError,
    );
    assertStringIncludes(err.diagnostic, 'TS2322');
    assertStringIncludes(err.diagnostic, 'registry.ts');
    assertEquals(await snapshotDir(targetDir), v1Snapshot);
    assertEquals(await fs.exists(join(projectRoot, '.netscript/generated/.staging')), false);
  });
});

Deno.test('replace-set: swap rename failure rolls back backup cleanly and preserves v1 bytes', async () => {
  await withTempProject(async (projectRoot) => {
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, '.netscript/generated/app');

    await executeTransactionalReplaceSet(
      {
        projectRoot,
        family: 'app',
        targetDir: '.netscript/generated/app',
        checkFileName: 'registry.check.ts',
        files: [
          { name: 'registry.ts', content: 'export const version = 1;\n' },
          { name: 'registry.check.ts', content: "import './registry.ts';\nexport {};\n" },
        ],
      },
      { fs, process },
    );
    const v1Snapshot = await snapshotDir(targetDir);

    let renameAttempt = 0;
    const swapErr = await assertRejects(
      () =>
        executeTransactionalReplaceSet(
          {
            projectRoot,
            family: 'app',
            targetDir: '.netscript/generated/app',
            checkFileName: 'registry.check.ts',
            files: [
              { name: 'registry.ts', content: 'export const version = 2;\n' },
              { name: 'registry.check.ts', content: "import './registry.ts';\nexport {};\n" },
            ],
          },
          {
            fs,
            process,
            fileOps: {
              rename: async (oldPath, newPath) => {
                renameAttempt += 1;
                // 1st rename moves target -> backup; 2nd rename (staging -> target) fails; 3rd rolls back backup -> target.
                if (renameAttempt === 2) {
                  throw new Error('simulated atomic rename failure');
                }
                await Deno.rename(oldPath, newPath);
              },
            },
          },
        ),
      ReplaceSetSwapError,
    );
    assertEquals(swapErr.rolledBack, true);
    assertEquals(await snapshotDir(targetDir), v1Snapshot);
  });
});

Deno.test('replace-set: dryRun checks staged output without mutating live target', async () => {
  await withTempProject(async (projectRoot) => {
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const result = await executeTransactionalReplaceSet(
      {
        projectRoot,
        family: 'devtools',
        targetDir: '.netscript/generated/devtools',
        checkFileName: 'devtools.check.ts',
        dryRun: true,
        files: [
          { name: 'devtools.registry.ts', content: 'export const items = [] as const;\n' },
          { name: 'devtools.check.ts', content: "import './devtools.registry.ts';\nexport {};\n" },
        ],
      },
      { fs, process },
    );
    assertEquals(result.outcome, 'dry-run');
    assertEquals(await fs.exists(join(projectRoot, '.netscript/generated/devtools')), false);
  });
});

Deno.test('replace-set: rejects ../ traversal and symlink escapes with PathContainmentError before any write', async () => {
  await withTempProject(async (projectRoot, outsideDir) => {
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    let writes = 0;
    const countingWrite = async (path: string, content: string) => {
      writes += 1;
      await Deno.writeTextFile(path, content, { createNew: true });
    };

    // 1. ../ traversal in targetDir
    await assertRejects(
      () =>
        executeTransactionalReplaceSet(
          {
            projectRoot,
            family: 'app',
            targetDir: '../outside/app',
            checkFileName: 'a.ts',
            files: [{ name: 'a.ts', content: 'export {};\n' }],
          },
          { fs, process, fileOps: { writeNewFile: countingWrite } },
        ),
      PathContainmentError,
    );

    // 2. ../ traversal in file name
    await assertRejects(
      () =>
        executeTransactionalReplaceSet(
          {
            projectRoot,
            family: 'app',
            targetDir: '.netscript/generated/app',
            checkFileName: '../escape.ts',
            files: [{ name: '../escape.ts', content: 'export {};\n' }],
          },
          { fs, process, fileOps: { writeNewFile: countingWrite } },
        ),
      PathContainmentError,
    );

    // 3. Symlinked target directory pointing outside projectRoot
    await Deno.mkdir(join(projectRoot, '.netscript/generated'), { recursive: true });
    await Deno.symlink(outsideDir, join(projectRoot, '.netscript/generated/app'));
    await assertRejects(
      () =>
        executeTransactionalReplaceSet(
          {
            projectRoot,
            family: 'app',
            targetDir: '.netscript/generated/app',
            checkFileName: 'a.ts',
            files: [{ name: 'a.ts', content: 'export {};\n' }],
          },
          { fs, process, fileOps: { writeNewFile: countingWrite } },
        ),
      PathContainmentError,
    );
    await Deno.remove(join(projectRoot, '.netscript/generated/app'));

    // 4. Symlinked file inside existing target directory
    await Deno.mkdir(join(projectRoot, '.netscript/generated/app'), { recursive: true });
    const outsideFile = join(outsideDir, 'secret.ts');
    await Deno.writeTextFile(outsideFile, 'export const secret = 1;\n');
    await Deno.symlink(outsideFile, join(projectRoot, '.netscript/generated/app/leak.ts'));
    await assertRejects(
      () =>
        executeTransactionalReplaceSet(
          {
            projectRoot,
            family: 'app',
            targetDir: '.netscript/generated/app',
            checkFileName: 'a.ts',
            files: [{ name: 'a.ts', content: 'export {};\n' }],
          },
          { fs, process, fileOps: { writeNewFile: countingWrite } },
        ),
      PathContainmentError,
    );

    assertEquals(writes, 0);
  });
});

Deno.test('subpath-resolver: rejects ../, absolute paths, and symlink escapes with PathContainmentError', async () => {
  await withTempProject(async (projectRoot, outsideDir) => {
    const fs = new DenoFileSystem();
    const pkgDir = join(projectRoot, 'local-plugin');
    await Deno.mkdir(pkgDir, { recursive: true });
    const escapedTarget = join(outsideDir, 'evil.ts');
    await Deno.writeTextFile(escapedTarget, 'export const evil = true;\n');
    await Deno.symlink(escapedTarget, join(pkgDir, 'linked.ts'));
    await Deno.writeTextFile(
      join(pkgDir, 'deno.json'),
      JSON.stringify({
        name: '@acme/escape',
        version: '1.0.0',
        exports: {
          './traversal': '../outside/evil.ts',
          './symlink': './linked.ts',
        },
      }),
    );

    const declared = {
      installationId: 'escape',
      manifestPath: join(projectRoot, 'plugins/escape/scaffold.plugin.json'),
      packageName: '@acme/escape',
      pointer: { export: './frontend', framework: 'fresh' as const },
      installation: {
        installationId: 'escape',
        mountId: 'escape',
        packageName: '@acme/escape',
        version: '1.0.0',
        source: await Deno.realPath(pkgDir),
      },
    };

    await assertRejects(
      () => resolvePluginSubpathSpecifier(declared, '../evil.ts', fs),
      PathContainmentError,
    );
    await assertRejects(
      () => resolvePluginSubpathSpecifier(declared, '/etc/passwd', fs),
      PathContainmentError,
    );
    await assertRejects(
      () => resolvePluginSubpathSpecifier(declared, './traversal', fs),
      PathContainmentError,
    );
    await assertRejects(
      () => resolvePluginSubpathSpecifier(declared, './symlink', fs),
      PathContainmentError,
    );
  });
});
