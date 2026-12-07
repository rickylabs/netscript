import { assertEquals, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { useLocalWorkspaceImports } from '../../../../../../tests/support/local-workspace-imports.ts';

const CLI_ROOT = resolve(dirname(fromFileUrl(import.meta.url)), '../../../../../..');
const REPO_ROOT = resolve(CLI_ROOT, '../..');
const PUBLIC_CLI_ENTRY = join(CLI_ROOT, 'bin/netscript.ts');
const FIXTURE_ROOT = join(CLI_ROOT, 'tests/fixtures/plugin-scaffolder');

async function writeDevtoolsV2Package(packageRoot: string): Promise<void> {
  await Deno.mkdir(packageRoot, { recursive: true });
  const manifest = JSON.parse(await Deno.readTextFile(join(FIXTURE_ROOT, 'scaffold.plugin.json')));
  delete manifest.postScripts;
  manifest.name = '@acme/plugin-dtv2';
  if (manifest.provider) manifest.provider.kind = 'sample';
  manifest.frontend = { export: './frontend', framework: 'fresh' };
  await Deno.writeTextFile(
    join(packageRoot, 'scaffold.plugin.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await Deno.writeTextFile(
    join(packageRoot, 'scaffold.ts'),
    `const index = Deno.args.indexOf('--context-json');
const ctx = JSON.parse(Deno.args[index + 1]);
const name = ctx.options.pluginName;
const created = ['plugins/' + name + '/plugin.ts'];
if (!ctx.dryRun) {
  await Deno.mkdir(ctx.workspaceRoot + '/plugins/' + name, { recursive: true });
  await Deno.writeTextFile(
    ctx.workspaceRoot + '/plugins/' + name + '/plugin.ts',
    'export const plugin = { name: ' + JSON.stringify(name) + ' };\\n',
  );
}
console.log(JSON.stringify({
  status: ctx.dryRun ? 'planned' : 'applied',
  createdFiles: created,
  modifiedFiles: [],
  databaseMigrationsAdded: false,
}));
`,
  );
  await Deno.writeTextFile(join(packageRoot, 'view.ts'), 'export const sampleView = 1;\n');
  await Deno.writeTextFile(join(packageRoot, 'panel.ts'), 'export const futurePanel = 2;\n');
  await Deno.writeTextFile(
    join(packageRoot, 'frontend.ts'),
    `export default [
  {
    contract: { family: 'app', major: 1 },
    pluginKind: 'sample',
    contributions: [
      {
        kind: 'route',
        id: 'overview',
        apiMajor: 1,
        title: 'Overview',
        routePattern: '/overview',
        loaderExport: './view',
      },
    ],
  },
  {
    contract: { family: 'devtools', major: 2 },
    pluginKind: 'sample',
    contributions: [
      {
        kind: 'panel',
        id: 'inspect',
        apiMajor: 1,
        title: 'Inspect',
        zone: 'plugin.detail/v1',
        viewExport: './panel',
      },
    ],
  },
];
`,
  );
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    `${
      JSON.stringify(
        {
          name: '@acme/plugin-dtv2',
          version: '1.0.0',
          exports: {
            './scaffold': './scaffold.ts',
            './frontend': './frontend.ts',
            './view': './view.ts',
            './panel': './panel.ts',
          },
        },
        null,
        2,
      )
    }\n`,
  );
}

async function runPublicCli(
  args: readonly string[],
  cwd: string,
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  const env = Object.fromEntries(
    Object.entries(Deno.env.toObject()).filter(([key]) => key !== 'DOCKER_HOST'),
  );
  env.NO_COLOR = '1';
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--allow-all', '--unstable-kv', PUBLIC_CLI_ENTRY, ...args],
    cwd,
    env,
    clearEnv: true,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decoder = new TextDecoder();
  return {
    code: output.code,
    stdout: decoder.decode(output.stdout),
    stderr: decoder.decode(output.stderr),
  };
}

async function hashProjectFilesExcludingReceipts(root: string): Promise<string> {
  const entries: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    const children: Deno.DirEntry[] = [];
    for await (const entry of Deno.readDir(dir)) children.push(entry);
    children.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of children) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (rel === '.netscript/agent' || rel.startsWith('.netscript/agent/')) continue;
      const full = join(dir, entry.name);
      if (entry.isSymlink) {
        const target = await Deno.readLink(full);
        entries.push(`L:${rel}:${target}`);
      } else if (entry.isDirectory) {
        entries.push(`D:${rel}`);
        await walk(full, rel);
      } else {
        const bytes = await Deno.readFile(full);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
          .join('');
        entries.push(`F:${rel}:${hex}`);
      }
    }
  };
  await walk(root, '');
  const total = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(entries.join('\n')));
  return Array.from(new Uint8Array(total), (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.test('window-mismatch e2e: real CLI plugin install + plugin doctor quarantines devtools/v2 and never silently drops it', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-e2e-dtv2-' });
  const projectRoot = join(root, 'doctor-e2e-app');
  const pkgRoot = join(root, 'pkg-dtv2');
  try {
    const initialized = await runPublicCli(
      [
        'init',
        'doctor-e2e-app',
        '--path',
        root,
        '--db',
        'none',
        '--app-name',
        'web',
        '--ci',
        '--yes',
        '--no-git',
        '--editor',
        'none',
      ],
      CLI_ROOT,
    );
    assertEquals(
      initialized.code,
      0,
      `init failed:\nSTDOUT:\n${initialized.stdout}\nSTDERR:\n${initialized.stderr}`,
    );
    // Resolve root workspace imports from this checkout: release-cut versions
    // intentionally do not exist on JSR before publication.
    await useLocalWorkspaceImports(projectRoot, REPO_ROOT);
    await writeDevtoolsV2Package(pkgRoot);

    const installed = await runPublicCli(
      [
        'plugin',
        'install',
        'sample',
        '--name',
        'sample-dt',
        '--local-path',
        pkgRoot,
        '--no-db',
        '--no-samples',
        '--skip-confirmation',
        '--ci',
        '--project-root',
        projectRoot,
      ],
      CLI_ROOT,
    );
    assertEquals(
      installed.code,
      0,
      `plugin install failed:\nSTDOUT:\n${installed.stdout}\nSTDERR:\n${installed.stderr}`,
    );

    const beforeHash = await hashProjectFilesExcludingReceipts(projectRoot);
    const doctor = await runPublicCli(
      ['plugin', 'doctor', '--project-root', projectRoot],
      CLI_ROOT,
    );
    const afterHash = await hashProjectFilesExcludingReceipts(projectRoot);

    const combined = `${doctor.stdout}\n${doctor.stderr}`;
    assertEquals(doctor.code, 1, `expected plugin doctor to exit 1:\n${combined}`);
    assertStringIncludes(
      combined,
      'sample-dt\terror\tdevtools:contribution:window-mismatch\twindow-mismatch quarantine: mountId "sample-dt" declared devtools/v2, outside host window [1] (quarantined, not silently dropped).',
    );
    assertStringIncludes(combined, 'Plugin doctor failed: sample-dt');
    // Generated files and installed plugin files remain byte-identical across doctor execution.
    assertEquals(afterHash, beforeHash);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
