import type { PluginCliArgs } from '../cli/mod.ts';
import type { AppTarget, ScaffolderContext } from '../protocol/mod.ts';
import type { NetScriptPlugin, PluginAdapter, PluginCommandConfig } from './contract.ts';
import { createDenoFileSystem, DEFAULT_PLUGIN_WORKSPACE_ROOT } from './defaults.ts';
import { createInstallScaffoldEntrypoint } from './commands/install.ts';
import { runPluginCliCommand } from './runner/plugin-cli-runner.ts';

/**
 * Create the core adapter for a NetScript plugin contract object.
 *
 * @param plugin Plugin contract supplying seams and optional handlers.
 * @returns Adapter with CLI and scaffold entrypoints.
 *
 * @example
 * ```ts
 * import type { NetScriptPlugin } from '@netscript/plugin/adapter';
 *
 * declare const plugin: NetScriptPlugin;
 *
 * const adapter = createPluginAdapter(plugin);
 * export default adapter.toCli();
 * ```
 */
export function createPluginAdapter(plugin: NetScriptPlugin): PluginAdapter {
  return {
    toCli() {
      return async (args: PluginCliArgs) => {
        const fileSystem = createDenoFileSystem();
        const target = readAppTarget(args);
        return await runPluginCliCommand({
          plugin,
          args,
          context: {
            workspaceRoot: readWorkspaceRoot(args),
            options: {},
            config: readConfig(args),
            dryRun: args.flags?.dryRun === true,
            fileSystem,
            ...(target ? { target } : {}),
          },
        });
      };
    },
    toScaffold() {
      return (context: ScaffolderContext) =>
        createInstallScaffoldEntrypoint(plugin, createDenoFileSystem())(context);
    },
  };
}

function readWorkspaceRoot(args: PluginCliArgs): string {
  const value = args.flags?.workspaceRoot;
  return typeof value === 'string' && value.length > 0 ? value : DEFAULT_PLUGIN_WORKSPACE_ROOT;
}

function readAppTarget(args: PluginCliArgs): AppTarget | undefined {
  const app = args.flags?.app;
  if (typeof app !== 'string' || app.trim().length === 0) return undefined;
  const framework = args.flags?.framework;
  if (framework !== undefined && framework !== 'fresh') {
    throw new TypeError(`Unsupported frontend target framework: ${String(framework)}.`);
  }
  return { app: app.trim(), framework: 'fresh' };
}

function readConfig(args: PluginCliArgs): PluginCommandConfig {
  const config: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(args.flags ?? {})) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      config[key] = value;
    }
  }
  return config;
}
