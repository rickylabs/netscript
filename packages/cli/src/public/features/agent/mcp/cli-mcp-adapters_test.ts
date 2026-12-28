import { assertEquals, assertStringIncludes } from '@std/assert';
import { join, toFileUrl } from '@std/path';
import {
  type CommandExecutorPort,
  createMcpCliServer,
  SpawnCommandExecutor,
  TOOL_NAMES,
} from '@netscript/mcp/cli';
import { CliProjectDoctor } from './cli-mcp-adapters.ts';
import { createAgentMcpOptions } from './run-agent-mcp.ts';
import { createPublicCommandDependencies } from '../../root/public-command-dependencies.ts';
import { CLI_PACKAGE_VERSION } from '../../../../kernel/assets/publish-assets.generated.ts';

Deno.test('CLI-hosted MCP defaults to the real CLI package version without a JSR child', () => {
  const dependencies = createPublicCommandDependencies({
    cwd: () => '/fixture',
    resolvePath: (path?: string) => path ?? '/fixture',
  });
  const executor = createAgentMcpOptions({ projectRoot: '/fixture' }, dependencies)
    .commandExecutor!;

  assertEquals(executor.identity.mode, 'host');
  assertEquals(executor.identity.version, CLI_PACKAGE_VERSION);
  assertEquals(executor.identity.command[0], Deno.execPath());
  assertEquals(
    executor.identity.command.some((part) => part.includes('jsr:@netscript/cli@')),
    false,
  );
});

Deno.test('CLI-hosted MCP executes a mismatched-version host entrypoint', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-cli-mcp-host-' });
  try {
    const entrypoint = join(root, 'host-cli.ts');
    await Deno.writeTextFile(
      entrypoint,
      'console.log(JSON.stringify({ marker: "local-host-cli", args: Deno.args }));\n',
    );
    const dependencies = createPublicCommandDependencies({
      cwd: () => root,
      resolvePath: (path?: string) => path ?? root,
    });
    const options = createAgentMcpOptions(
      { projectRoot: root },
      dependencies,
      {
        compiled: false,
        execPath: Deno.execPath(),
        mainModule: toFileUrl(entrypoint).href,
        version: '9.9.9-host',
      },
    );
    const server = createMcpCliServer(options);

    const listed = await server.handle({
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/call',
      params: { name: 'list_commands', arguments: {} },
    });
    const listIdentity = (listed?.result?.structuredContent as {
      executor: { version: string; command: string[] };
    }).executor;
    assertEquals(listIdentity.version, '9.9.9-host');
    assertEquals(
      listIdentity.command.some((part) => part.includes('jsr:@netscript/cli@')),
      false,
    );

    const executed = await server.handle({
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: {
        name: 'execute_command',
        arguments: { command: 'generate', args: ['plugins'] },
      },
    });
    const result = executed?.result?.structuredContent as {
      executor: { version: string; command: string[] };
      exitCode: number;
      outputTail: string;
    };
    assertEquals(result.exitCode, 0);
    assertEquals(result.executor.version, '9.9.9-host');
    assertEquals(
      result.executor.command.some((part) => part.includes('jsr:@netscript/cli@')),
      false,
    );
    assertStringIncludes(result.outputTail, '"marker":"local-host-cli"');
    assertStringIncludes(result.outputTail, '"args":["generate","plugins"]');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('an injected host executor reports identity distinct from standalone MCP', () => {
  const executor = new SpawnCommandExecutor({
    cliCommand: ['/fixture/netscript-host'],
    mode: 'host',
    version: '9.9.9-host',
  });
  assertEquals(executor.identity, {
    mode: 'host',
    version: '9.9.9-host',
    command: ['/fixture/netscript-host'],
  });
});

Deno.test('agent MCP adapters expose real verbs and non-stub plugin doctor results', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-cli-mcp-adapters-' });
  try {
    const dependencies = createPublicCommandDependencies({
      cwd: () => root,
      resolvePath: (path?: string) => path ?? root,
    });
    const catalog = createAgentMcpOptions({ projectRoot: root }, dependencies)
      .commandCatalog!;
    const doctor = new CliProjectDoctor(() =>
      Promise.resolve([{
        pluginName: 'workers',
        status: 'healthy',
        checks: Array.from({ length: 25 }, (_, index) => ({
          id: `manifest-${index}`,
          title: `Manifest ${index} resolved`,
          status: 'healthy' as const,
          message: 'workers',
        })),
      }])
    );
    const executed: Array<{ path: readonly string[]; args: readonly string[] }> = [];
    const executor: CommandExecutorPort = {
      identity: { mode: 'host', version: '9.9.9', command: ['netscript'] },
      execute: (request) => {
        executed.push(request);
        return Promise.resolve({
          executor: { mode: 'host', version: '9.9.9', command: ['netscript'] },
          status: 'pass',
          exitCode: 0,
          durationMs: 1,
          outputTail: 'plugins listed',
          truncated: false,
          timedOut: false,
        });
      },
    };
    const server = createMcpCliServer({
      projectRoot: root,
      commandCatalog: catalog,
      commandExecutor: executor,
      projectDoctor: doctor,
    });
    const initialized = await server.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
    });
    assertEquals(
      (initialized?.result as { serverInfo: { name: string } }).serverInfo.name,
      '@netscript/mcp',
    );
    const listed = await server.handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    assertEquals(
      (listed?.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name),
      [...TOOL_NAMES],
    );
    const commands = await server.handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_commands', arguments: { filter: 'plugin' } },
    });
    const commandText = JSON.stringify(commands?.result);
    assertStringIncludes(commandText, 'plugin');
    assertStringIncludes(commandText, 'plugin enable');
    if (commandText.includes('catalog not wired')) {
      throw new Error(
        'list_commands used the standalone MCP fallback instead of the public CLI registry',
      );
    }
    const allowed = await server.handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'execute_command',
        arguments: { command: 'plugin', args: ['list', '--project-root', root] },
      },
    });
    assertEquals(allowed?.result?.isError, false);
    assertEquals(executed, [{
      path: ['plugin'],
      args: ['list', '--project-root', root],
    }]);
    const denied = await server.handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'execute_command',
        arguments: { command: 'deploy', args: [] },
      },
    });
    assertEquals(denied?.result?.isError, true);
    assertStringIncludes(JSON.stringify(denied?.result), 'deny_deploy');
    assertEquals(executed.length, 1);
    const diagnosis = await server.handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'doctor', arguments: {} },
    });
    const doctorText = JSON.stringify(diagnosis?.result);
    assertEquals(diagnosis?.error, undefined);
    assertStringIncludes(doctorText, 'workers:manifest-0');
    assertStringIncludes(doctorText, 'plugins_additional_checks');
    if (doctorText.includes('not wired')) {
      throw new Error('doctor used the unwired project stub');
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('CLI-hosted MCP enforces the identical three-tier DB policy and governed DB tools', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-cli-mcp-db-policy-' });
  try {
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          PrimaryDatabase: 'main',
          Databases: {
            main: { Name: 'main', Driver: 'Drizzle', Engine: 'Postgres', RoleScoped: true },
          },
        },
      }),
    );
    const dependencies = createPublicCommandDependencies({
      cwd: () => root,
      resolvePath: (path?: string) => path ?? root,
    });
    const options = createAgentMcpOptions({ projectRoot: root }, dependencies);
    const server = createMcpCliServer(options);

    const studioDenied = await server.handle({
      jsonrpc: '2.0',
      id: 40,
      method: 'tools/call',
      params: { name: 'execute_command', arguments: { command: 'db studio', args: [] } },
    });
    assertEquals(studioDenied?.result?.isError, true);
    assertStringIncludes(JSON.stringify(studioDenied?.result), 'deny_db_studio');

    const migrateConfirm = await server.handle({
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: { name: 'execute_command', arguments: { command: 'db migrate', args: [] } },
    });
    assertEquals(migrateConfirm?.result?.isError, true);
    assertStringIncludes(JSON.stringify(migrateConfirm?.result), 'confirmation_required');

    const urlRefused = await server.handle({
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: {
        name: 'execute_command',
        arguments: { command: 'db plan', args: ['--url', 'postgres://evil/db'] },
      },
    });
    assertEquals(urlRefused?.result?.isError, true);
    assertStringIncludes(JSON.stringify(urlRefused?.result), 'untrusted_target_override');

    const inspected = await server.handle({
      jsonrpc: '2.0',
      id: 43,
      method: 'tools/call',
      params: { name: 'db_inspect_spaces', arguments: {} },
    });
    assertEquals(inspected?.result?.isError, false);
    assertStringIncludes(JSON.stringify(inspected?.result), '"configKey":"main"');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
