import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { generateAspireCliTaskRunner } from '../../templates/workspace/aspire-cli-task.ts';
import {
  generateQualityRunner,
  isUnmodifiedLegacyQualityRunner,
} from '../../templates/workspace/quality-runner.ts';
import { parseAppSettings } from '@netscript/aspire/config';
import { HelpersGeneratorPipeline } from '../../templates/aspire/helpers/helpers-generator-pipeline.ts';
import { ASPIRE_SURFACE_MARKER } from '../../domain/aspire-generated-surface.ts';
import { DenoGeneratedSourceFormatter } from '../runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../runtime/process/deno-process.ts';
import type { ProcessPort } from '../../ports/process-port.ts';
import { checkAspire } from '../../../public/features/generate/aspire/check-aspire.ts';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';
import { DenoFileSystem } from '../runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../scaffold/template-adapter.ts';
import {
  regenerateAspireHelpers,
  regenerateAspireHelpersWithDependencies,
} from './workspace-mutator.ts';
import { SCAFFOLD_APP_CATALOG } from '../../constants/scaffold/scaffold-app-catalog.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import { MemoryFileSystemAdapter } from '../scaffold/memory-fs.ts';
import sourceWorkspace from '../../../../../../deno.json' with { type: 'json' };

function appsettings(databases: Record<string, unknown> = {}): string {
  return JSON.stringify({
    NetScript: {
      Name: 'shop',
      Version: '1.0.0',
      Otel: { HttpEndpoint: 'http://localhost:4318', Protocol: 'http/protobuf' },
      Databases: databases,
      Cache: {},
      Services: {},
      Plugins: {},
      BackgroundProcessors: {},
      Apps: {},
      Tools: {},
    },
  });
}

Deno.test('Aspire helper regeneration compares and writes canonical content', async () => {
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const formattedPaths: string[] = [];
  const formatter: GeneratedSourceFormatterPort = {
    formatContents: (files) =>
      Promise.resolve(files.map((file) => {
        formattedPaths.push(file.targetPath);
        return file.content.replace(
          ASPIRE_SURFACE_MARKER,
          `${ASPIRE_SURFACE_MARKER}// canonical\n`,
        );
      })),
    formatContent: (path, content) => {
      formattedPaths.push(path);
      return Promise.resolve(
        content.replace(ASPIRE_SURFACE_MARKER, `${ASPIRE_SURFACE_MARKER}// canonical\n`),
      );
    },
    formatFiles: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }),
  };

  try {
    await writeProject(fs, root);
    await fs.writeFile(join(root, 'appsettings.json'), appsettings());
    const scaffolder = new Scaffolder(templateAdapter, fs);
    const first = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
    });
    const helperPath = join(root, '.netscript', 'aspire-cli.ts');
    assertEquals(first.includes(helperPath), true);
    assertStringIncludes(await fs.readFile(helperPath), 'NETSCRIPT_ASPIRE_CLI');
    assertStringIncludes(await fs.readFile(helperPath), 'netscript generate aspire');
    const snapshot = await readFiles(fs, first);
    const dryRun = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      dryRun: true,
      force: true,
      formatter,
    });
    assertEquals(dryRun, first);
    assertEquals(await readFiles(fs, first), snapshot);

    const forced = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      force: true,
      formatter,
    });
    const second = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
    });

    assertEquals(first.length > 0, true);
    assertEquals(forced, first);
    assertEquals(second, []);
    assertEquals(formattedPaths.length, first.length * 4);
    await fs.writeFile(helperPath, `${ASPIRE_SURFACE_MARKER}// stale helper\n`);
    const preview = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      dryRun: true,
      formatter,
    });
    assertEquals(preview, [helperPath]);
    assertEquals(await fs.readFile(helperPath), `${ASPIRE_SURFACE_MARKER}// stale helper\n`);
    assertEquals(
      await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, { formatter }),
      [helperPath],
    );
    for (const path of first) {
      assertEquals(
        (await fs.readFile(path)).startsWith(`${ASPIRE_SURFACE_MARKER}// canonical\n`),
        true,
      );
    }

    // #2923: an authored (unmarked) apphost.mts is preserved without --force and reported.
    const apphostPath = join(root, 'aspire', 'apphost.mts');
    const authoredAppHost = '// custom project-authored AppHost entrypoint\nexport {};\n';
    await fs.writeFile(apphostPath, authoredAppHost);
    const skippedDryRun: string[] = [];
    const authoredDryRun = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      dryRun: true,
      formatter,
      onSkippedAuthored: (path) => skippedDryRun.push(path),
    });
    assertEquals(authoredDryRun, []);
    assertEquals(skippedDryRun, [apphostPath]);

    const skippedReal: string[] = [];
    const authoredReal = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
      onSkippedAuthored: (path) => skippedReal.push(path),
    });
    assertEquals(authoredReal, []);
    assertEquals(skippedReal, [apphostPath]);
    assertEquals(await fs.readFile(apphostPath), authoredAppHost);

    // Explicit --force overwrites the authored file when requested.
    const forcedOverAuthored = await regenerateAspireHelpers(
      root,
      fs,
      scaffolder,
      templateAdapter,
      { force: true, formatter },
    );
    assertEquals(forcedOverAuthored.includes(apphostPath), true);
    assertEquals((await fs.readFile(apphostPath)).startsWith(ASPIRE_SURFACE_MARKER), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

async function readFiles(
  fs: DenoFileSystem,
  paths: readonly string[],
): Promise<Readonly<Record<string, string>>> {
  return Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, await fs.readFile(path)] as const)),
  );
}

Deno.test('plugin-add helper regeneration degrades on probe timeout; inspection retains its typed cause', async () => {
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const nativeProcess = new DenoProcess();
  let timeouts = 0;
  const process: ProcessPort = {
    exec: (command, args, options) => {
      if (args.some((arg) => arg.endsWith('/configured-plugin-manifest-probe-child.ts'))) {
        timeouts++;
        return Promise.resolve({ code: 124, stdout: '', stderr: '', timedOut: true });
      }
      return nativeProcess.exec(command, args, options);
    },
  };
  try {
    await fs.writeFile(
      join(root, 'deno.json'),
      JSON.stringify({
        catalog: sourceWorkspace.catalog,
        imports: {
          '@netscript/config':
            new URL('../../../../../../packages/config/mod.ts', import.meta.url).href,
        },
      }),
    );
    await fs.writeFile(
      join(root, 'netscript.config.ts'),
      `import { defineConfig } from '@netscript/config';
export default defineConfig({ name: 'shop', databases: { config: [] }, plugins: ['@fixture/plugin-timeout'] });
`,
    );
    await fs.writeFile(join(root, 'appsettings.json'), appsettings());
    await fs.createDir(join(root, 'aspire'));
    // This is the same helper boundary called after plugin installation/reconciliation.
    const server = Deno.serve(
      { hostname: '127.0.0.1', port: 0, onListen() {} },
      () => new Response('export {};\n', { headers: { 'content-type': 'application/javascript' } }),
    );
    try {
      const prepared = await nativeProcess.exec(Deno.execPath(), [
        'cache',
        '--config',
        join(root, 'deno.json'),
        '--lock',
        join(root, 'deno.lock'),
        `http://127.0.0.1:${server.addr.port}/fixture-lock.js`,
      ], { cwd: root, timeoutMs: 3_000, maxOutputBytes: 65_536 });
      assertEquals(prepared.code, 0, prepared.stderr);
    } finally {
      await server.shutdown();
    }
    const written = await regenerateAspireHelpersWithDependencies(
      root,
      fs,
      new Scaffolder(templateAdapter, fs),
      templateAdapter,
      { process, formatter: new DenoGeneratedSourceFormatter(nativeProcess) },
    );
    assertEquals(written.length, 17);
    const before = await readFiles(fs, written);
    const report = await checkAspire(root, {
      fs,
      templateAdapter,
      process,
      formatter: new DenoGeneratedSourceFormatter(nativeProcess),
    });
    assertEquals(timeouts, 2);
    assertEquals(report.status, 'inspection-failure');
    assertEquals(report.exitCode, 1);
    assertEquals(report.outputs, []);
    assertEquals(report.drift[0].kind, 'inspection-failure');
    assertStringIncludes(report.drift[0].message ?? '', '@fixture/plugin-timeout');
    assertStringIncludes(report.drift[0].message ?? '', 'timed out');
    assertStringIncludes(report.drift[0].message ?? '', '30000');
    assertEquals(await readFiles(fs, written), before);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('Aspire helper regeneration declares pg in aspire/deno.json for an existing PostgreSQL AppHost', async () => {
  // Regression (#1726 IMPL-EVAL): the regenerated helpers emit `postgres_auth`, which loads `pg`;
  // an AppHost without `pg` declared in aspire/deno.json must gain the import on the same path.
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  try {
    await writeProject(fs, root);
    await fs.writeFile(
      join(root, 'appsettings.json'),
      appsettings({ main: { Engine: 'Postgres', Mode: 'Container', DatabaseName: 'main' } }),
    );
    const denoJsonPath = join(root, 'aspire', 'deno.json');
    const initialDenoJson = JSON.stringify({
      imports: {
        'vscode-jsonrpc/node.js': 'npm:vscode-jsonrpc@8.2.0/node.js',
        'left-pad': 'npm:left-pad@1.3.0',
      },
    });
    await fs.writeFile(denoJsonPath, initialDenoJson);

    const dryRun = await regenerateAspireHelpersWithDependencies(
      root,
      fs,
      scaffolder,
      templateAdapter,
      {
        dryRun: true,
        formatter: new DenoGeneratedSourceFormatter(new DenoProcess()),
      },
    );
    assertEquals(dryRun.includes(denoJsonPath), true);
    assertEquals(await fs.readFile(denoJsonPath), initialDenoJson);

    const written = await regenerateAspireHelpersWithDependencies(
      root,
      fs,
      scaffolder,
      templateAdapter,
      { formatter: new DenoGeneratedSourceFormatter(new DenoProcess()) },
    );
    const helper = await fs.readFile(
      join(root, 'aspire', '.helpers', 'register-infrastructure.mts'),
    );
    assertEquals(helper.includes("withHealthCheck('main_auth')"), true);
    assertEquals(written.includes(denoJsonPath), true);
    assertEquals(JSON.parse(await fs.readFile(denoJsonPath)).imports, {
      'vscode-jsonrpc/node.js': 'npm:vscode-jsonrpc@8.2.0/node.js',
      'left-pad': 'npm:left-pad@1.3.0',
      'drizzle-orm/postgres/client':
        `npm:drizzle-orm@${SCAFFOLD_APP_CATALOG.DRIZZLE_ORM}/postgres/client`,
    });

    const again = await regenerateAspireHelpersWithDependencies(
      root,
      fs,
      scaffolder,
      templateAdapter,
      { formatter: new DenoGeneratedSourceFormatter(new DenoProcess()) },
    );
    assertEquals(again.includes(denoJsonPath), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('Aspire helper regeneration refuses legacy Node.js aspire/package.json workspaces before any write', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/project/appsettings.json', appsettings());
  await fs.writeFile('/project/aspire/package.json', JSON.stringify({ name: 'legacy' }));
  const writes: string[] = [];
  const writeFile = fs.writeFile.bind(fs);
  fs.writeFile = async (path, content) => {
    writes.push(path);
    await writeFile(path, content);
  };
  const templateAdapter = new StringTemplateAdapter(fs);

  for (const regenerate of [regenerateAspireHelpers, regenerateAspireHelpersWithDependencies]) {
    await assertRejects(
      () =>
        regenerate(
          '/project',
          fs,
          new Scaffolder(templateAdapter, fs),
          templateAdapter,
          { formatter: new DenoGeneratedSourceFormatter(new DenoProcess()) },
        ),
      ScaffoldValidationError,
      'Legacy Node.js Aspire AppHost detected',
    );
  }
  assertEquals(writes, []);
});

Deno.test('Aspire regeneration formats all 17 outputs with two bounded subprocesses with byte-identical results', async () => {
  const controlModule = Deno.env.get('NETSCRIPT_ASPIRE_REGEN_MODULE');
  const regenerate: typeof regenerateAspireHelpers = controlModule
    ? (await import(controlModule)).regenerateAspireHelpers
    : regenerateAspireHelpers;
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templates = new StringTemplateAdapter(fs);
  const nativeProcess = new DenoProcess();
  let formattingProcesses = 0;
  const process: ProcessPort = {
    exec: async (command, args, options) => {
      if (command === 'deno' && args[0] === 'fmt') formattingProcesses++;
      const result = await nativeProcess.exec(command, args, options);
      if (args.some((arg) => arg.endsWith('/generated-source-batch-child.ts'))) {
        formattingProcesses++;
        if (result.code === 0) {
          const response: { formatterProcesses: number } = JSON.parse(result.stdout);
          formattingProcesses += response.formatterProcesses;
        }
      }
      return result;
    },
  };
  const formatter = new DenoGeneratedSourceFormatter(process);
  try {
    await fs.writeFile(
      join(root, 'deno.json'),
      JSON.stringify({
        catalog: sourceWorkspace.catalog,
        imports: {
          '@netscript/config':
            new URL('../../../../../../packages/config/mod.ts', import.meta.url).href,
        },
      }),
    );
    await fs.writeFile(
      join(root, 'netscript.config.ts'),
      `import { defineConfig } from '@netscript/config';
export default defineConfig({ name: 'shop', databases: { config: [] }, plugins: [] });
`,
    );
    await fs.writeFile(join(root, 'appsettings.json'), appsettings());
    await fs.createDir(join(root, 'aspire'));
    const scaffolder = new Scaffolder(templates, fs);
    const files = await regenerate(root, fs, scaffolder, templates, {
      formatter,
      process,
    });
    assertEquals(files.length, 17);
    assertEquals(formattingProcesses, 2);
    const parsed = await parseAppSettings(join(root, 'appsettings.json'));
    const raw = await new HelpersGeneratorPipeline(templates).execute({
      config: parsed.config,
      configPath: '../appsettings.json',
      generateAppHost: true,
    });
    // The previous per-file formatter is the compatibility oracle, outside the counted boundary.
    const previousFormatter = new DenoGeneratedSourceFormatter(nativeProcess);
    for (const file of raw) {
      const path = join(root, 'aspire', file.path);
      assertEquals(
        await fs.readFile(path),
        await previousFormatter.formatContent(path, ASPIRE_SURFACE_MARKER + file.content),
      );
    }
    const helperPath = join(root, '.netscript', 'aspire-cli.ts');
    assertEquals(
      await fs.readFile(helperPath),
      await previousFormatter.formatContent(
        helperPath,
        ASPIRE_SURFACE_MARKER + generateAspireCliTaskRunner(),
      ),
    );
    assertEquals(
      await regenerate(root, fs, scaffolder, templates, { formatter, process }),
      [],
    );
    assertEquals(formattingProcesses, 4);
    const report = await checkAspire(root, { fs, templateAdapter: templates, formatter, process });
    assertEquals(report.status, 'current');
    assertEquals(formattingProcesses, 6);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

async function writeProject(fs: DenoFileSystem, root: string): Promise<void> {
  const repoRoot = new URL('../../../../../../', import.meta.url);
  await fs.writeFile(
    join(root, 'deno.json'),
    JSON.stringify({
      catalog: sourceWorkspace.catalog,
      imports: {
        '@netscript/config': new URL('packages/config/mod.ts', repoRoot).href,
      },
    }),
  );
  await fs.writeFile(
    join(root, 'netscript.config.ts'),
    `import { defineConfig } from '@netscript/config';

export default defineConfig({ name: 'shop', databases: { config: [] }, plugins: [] });
`,
  );
  await fs.createDir(join(root, 'aspire'));
}
// #1996: `generate aspire` in a --no-aspire project names the real cause.
Deno.test('Aspire helper regeneration refuses a project scaffolded without Aspire', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/project/appsettings.json', appsettings());
  const authored = await fs.readFile('/project/appsettings.json');
  const writes: string[] = [];
  const writeFile = fs.writeFile.bind(fs);
  fs.writeFile = async (path, content) => {
    writes.push(path);
    await writeFile(path, content);
  };
  const templateAdapter = new StringTemplateAdapter(fs);

  for (const regenerate of [regenerateAspireHelpers, regenerateAspireHelpersWithDependencies]) {
    await assertRejects(
      () =>
        regenerate(
          '/project',
          fs,
          new Scaffolder(templateAdapter, fs),
          templateAdapter,
          { formatter: new DenoGeneratedSourceFormatter(new DenoProcess()) },
        ),
      ScaffoldValidationError,
      'this project was scaffolded without Aspire (netscript init --no-aspire)',
    );
  }
  assertEquals(writes, []);
  assertEquals(await fs.readFile('/project/appsettings.json'), authored);
  assertEquals(await fs.exists('/project/aspire'), false);
});

Deno.test('regenerateAspireHelpers upgrades only unmodified legacy quality-runner and preserves body-edited runners', async () => {
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  // Reconstruct the pre-Aspire-17 release, which also predates the Nitro build directories.
  const stockLegacyRunner = generateQualityRunner().replace(
    "  '.fresh',\n  '.nitro',\n  '.output',\n",
    '',
  ).replace(
    [
      "  const nativeConfig = resolve(projectRoot, 'aspire/deno.json');",
      '  const args = (await isFile(nativeConfig))',
      "    ? ['check', '--unstable-kv', '--config', 'aspire/deno.json', ...files]",
      '    : [',
      "      'run',",
      "      '--allow-read',",
      "      '--allow-env',",
      "      'aspire/node_modules/typescript/bin/tsc',",
      "      '--noEmit',",
      "      '-p',",
      "      'aspire/tsconfig.apphost.json',",
      '    ];',
      "  const output = await new Deno.Command('deno', {",
      '    args,',
    ].join('\n'),
    [
      "  const output = await new Deno.Command('deno', {",
      '    args: [',
      "      'run',",
      "      '--allow-read',",
      "      '--allow-env',",
      "      'aspire/node_modules/typescript/bin/tsc',",
      "      '--noEmit',",
      "      '-p',",
      "      'aspire/tsconfig.apphost.json',",
      '    ],',
    ].join('\n'),
  );
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stockLegacyRunner));
  assertEquals(
    new Uint8Array(digest).toHex(),
    '3704a834cf105d03d830b26221596054d06aa0330855604ddeff027764e741d0',
  );
  assertEquals(await isUnmodifiedLegacyQualityRunner(stockLegacyRunner), true);
  assertEquals(
    await isUnmodifiedLegacyQualityRunner(stockLegacyRunner.replaceAll('\n', '\r\n')),
    true,
  );

  try {
    await writeProject(fs, root);
    await fs.writeFile(join(root, 'appsettings.json'), appsettings());
    await fs.createDir(join(root, '.netscript'));
    const qualityRunnerPath = join(root, '.netscript', 'quality-runner.ts');
    await fs.writeFile(qualityRunnerPath, stockLegacyRunner);
    const scaffolder = new Scaffolder(templateAdapter, fs);

    // 1. Dry-run reports the stock legacy runner without modifying bytes.
    const dryRunWritten = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      dryRun: true,
      formatter,
    });
    assertEquals(dryRunWritten.includes(qualityRunnerPath), true);
    assertEquals(await fs.readFile(qualityRunnerPath), stockLegacyRunner);

    // 2. Non-dry-run replaces the stock legacy runner byte-for-byte.
    const upgraded = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
    });
    assertEquals(upgraded.includes(qualityRunnerPath), true);
    const updatedRunner = await fs.readFile(qualityRunnerPath);
    assertEquals(updatedRunner, generateQualityRunner());
    assertStringIncludes(updatedRunner, 'aspire/deno.json');
    assertStringIncludes(updatedRunner, "'.output'");

    // 3. Re-running on an already-upgraded runner is an idempotent no-op.
    const secondPass = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
    });
    assertEquals(secondPass, []);

    // 4. Body-only edit retaining the generated header (e.g. adding 'jobs' to SOURCE_ROOTS) is preserved.
    const bodyEditedRunner = stockLegacyRunner.replace(
      "  'database',\n",
      "  'database',\n  'jobs',\n",
    );
    assertEquals(
      bodyEditedRunner.startsWith('// GENERATED BY @netscript/cli. DO NOT EDIT.'),
      true,
    );
    assertEquals(await isUnmodifiedLegacyQualityRunner(bodyEditedRunner), false);
    await fs.writeFile(qualityRunnerPath, bodyEditedRunner);
    const thirdPass = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
    });
    assertEquals(thirdPass, []);
    assertEquals(await fs.readFile(qualityRunnerPath), bodyEditedRunner);

    // 5. Header-changed custom runner is also preserved untouched.
    const customRunner = `// custom workspace runner\n${stockLegacyRunner}`;
    await fs.writeFile(qualityRunnerPath, customRunner);
    const fourthPass = await regenerateAspireHelpers(root, fs, scaffolder, templateAdapter, {
      formatter,
    });
    assertEquals(fourthPass, []);
    assertEquals(await fs.readFile(qualityRunnerPath), customRunner);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
