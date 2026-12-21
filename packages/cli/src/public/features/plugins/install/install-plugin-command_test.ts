import { DenoGeneratedSourceFormatter } from '../../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { writeInstalledAuthFixture } from '../../../../../tests/installed-auth-fixture.ts';
import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { PluginRegistryScaffolder } from '../../../../kernel/adapters/plugin/registry-scaffolder.ts';
import { PluginWorkspaceMutator } from '../../../../kernel/adapters/plugin/workspace-mutator.ts';
import { Scaffolder } from '../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../kernel/adapters/scaffold/template-adapter.ts';
import { PluginKindRegistry } from '../../../../kernel/application/registries/plugin-kind-registry.ts';
import { createPluginInstallCommand } from './install-plugin-command.ts';

const REPOSITORY_ROOT = resolve(dirname(fromFileUrl(import.meta.url)), '../../../../../../..');

Deno.test('plugin install completion omits template port when host port is not pinned', async () => {
  const messages = await runStreamsInstall();
  const installed = messages.find((message) => message.startsWith('Installed '));
  assert(installed);
  assertEquals(
    installed,
    'Installed stream plugin "streams". View its endpoint in the Aspire dashboard.',
  );
  assertEquals(/\d/.test(installed), false);
});

Deno.test('plugin install completion prints an explicitly pinned host port', async () => {
  const messages = await runStreamsInstall(61234);
  const installed = messages.find((message) => message.startsWith('Installed '));
  assertEquals(installed, 'Installed stream plugin "streams" on port 61234.');
});

Deno.test('the worker alias stops before writing a workspace without streams', async () => {
  await runStreamsInstall(undefined, undefined, true);
});

async function runStreamsInstall(
  hostPort?: number,
  browserTopology?: string,
  missingStreams = false,
): Promise<string[]> {
  const projectRoot = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  const messages: string[] = [];
  try {
    await Deno.writeTextFile(
      join(projectRoot, 'appsettings.json'),
      JSON.stringify(
        {
          NetScript: {
            Name: 'fixture-app',
            Services: {},
            Plugins: {},
            BackgroundProcessors: {},
          },
        },
        null,
        2,
      ) + '\n',
    );
    await Deno.writeTextFile(join(projectRoot, 'deno.json'), '{"workspace":[],"imports":{}}\n');
    await Deno.writeTextFile(
      join(projectRoot, 'netscript.config.ts'),
      "export default { name: 'fixture-app', databases: { config: [] }, plugins: [] };\n",
    );

    if (browserTopology) {
      const settingsPath = join(projectRoot, 'appsettings.json');
      const settings = JSON.parse(await fs.readFile(settingsPath));
      settings.NetScript.Apps = {
        web: { Type: 'app', Auth: { BrowserTopology: browserTopology } },
      };
      await fs.writeFile(settingsPath, JSON.stringify(settings));
      await writeInstalledAuthFixture(fs, projectRoot);
      await fs.writeFile(join(projectRoot, 'apps/web/utils.ts'), '');
      await fs.writeFile(join(projectRoot, 'auth/bff.ts'), '// preserved browser helper\n');
    }

    const args = [
      missingStreams ? 'worker' : 'stream',
      '--no-db',
      '--no-samples',
      '--skip-confirmation',
      '--local-path',
      join(REPOSITORY_ROOT, 'plugins', missingStreams ? 'workers' : 'streams'),
      '--project-root',
      projectRoot,
    ];
    if (hostPort !== undefined) args.push('--port', String(hostPort));

    const command = createPluginInstallCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      print: (message) => messages.push(message),
      installPluginDependencies: {
        formatter: new DenoGeneratedSourceFormatter(new DenoProcess()),
        fs,
        scaffolder,
        templateAdapter,
        registry: new PluginKindRegistry(),
        registryScaffolder: new PluginRegistryScaffolder(scaffolder),
        workspaceMutator: new PluginWorkspaceMutator(fs),
        processRunner: new DenoProcess(),
        regenerateHelpers: () => Promise.resolve([]),
        generateRegistries: () => Promise.resolve([]),
      },
    });
    if (missingStreams) {
      const settings = join(projectRoot, 'appsettings.json');
      const before = await fs.readFile(settings);
      await assertRejects(() => command.parse(args), Error, 'netscript plugin install streams');
      assertEquals(await fs.readFile(settings), before);
      assertEquals(await fs.exists(join(projectRoot, 'workers')), false);
      return messages;
    }
    await command.parse(args);

    if (browserTopology) {
      assertEquals(
        await fs.readFile(join(projectRoot, 'auth/bff.ts')),
        '// preserved browser helper\n',
      );
    }
    return messages;
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
}

for (const topology of ['authored', 'scaffold']) {
  Deno.test(`plugin install prints informational browser-auth preservation for ${topology} topology`, async () => {
    const messages = await runStreamsInstall(undefined, topology);
    const line = messages.find((message) => message.startsWith('browser-auth: auth/bff.ts:'));
    assert(line);
    assertStringIncludes(line, topology === 'authored' ? 'authored topology' : 'already present');
    assertStringIncludes(line, 'divergent');
    assert(messages.some((message) => message.startsWith('Installed ')));
  });
}

Deno.test('plugin install prints starter drift when re-installing over an edited frontend starter', async () => {
  const projectRoot = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  try {
    await Deno.writeTextFile(
      join(projectRoot, 'appsettings.json'),
      JSON.stringify(
        {
          NetScript: {
            Name: 'fixture-app',
            Services: {},
            Plugins: {},
            BackgroundProcessors: {},
          },
        },
        null,
        2,
      ) + '\n',
    );
    await Deno.writeTextFile(join(projectRoot, 'deno.json'), '{"workspace":[],"imports":{}}\n');
    await Deno.writeTextFile(
      join(projectRoot, 'netscript.config.ts'),
      "export default { name: 'fixture-app', databases: { config: [] }, plugins: [] };\n",
    );

    const runAiInstall = async (force: boolean): Promise<string[]> => {
      const out: string[] = [];
      const args = [
        'ai',
        '--name',
        'ai',
        '--no-db',
        '--skip-confirmation',
        '--ci',
        '--local-path',
        join(REPOSITORY_ROOT, 'plugins', 'ai'),
        '--project-root',
        projectRoot,
      ];
      if (force) args.push('--force');
      await createPluginInstallCommand({
        resolveProjectRoot: () => Promise.resolve(projectRoot),
        print: (message) => out.push(message),
        installPluginDependencies: {
          formatter: new DenoGeneratedSourceFormatter(new DenoProcess()),
          fs,
          scaffolder,
          templateAdapter,
          registry: new PluginKindRegistry(),
          registryScaffolder: new PluginRegistryScaffolder(scaffolder),
          workspaceMutator: new PluginWorkspaceMutator(fs),
          processRunner: new DenoProcess(),
          regenerateHelpers: () => Promise.resolve([]),
          generateRegistries: () => Promise.resolve([]),
        },
      }).parse(args);
      return out;
    };

    await runAiInstall(false);
    const chatRoutePath = join(projectRoot, 'ai/routes/chat.tsx');
    const edited = `${await fs.readFile(chatRoutePath)}\n// custom user edit\n`;
    await fs.writeFile(chatRoutePath, edited);

    const secondMessages = await runAiInstall(true);
    const driftLine = secondMessages.find((line) =>
      line.includes('Starter drift (preserved, not overwritten): ai/routes/chat.tsx')
    );
    assert(driftLine, secondMessages.join('\n'));
    assertEquals(await fs.readFile(chatRoutePath), edited);
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
});
