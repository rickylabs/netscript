import { renderDoctorReport } from '../../../../kernel/presentation/output/render-doctor-report.ts';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { Command } from '@cliffy/command';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../kernel/application/registries/template-registry.ts';
import { installPlugin, type InstallPluginDependencies } from './install-plugin.ts';
import {
  parseList,
  type ProjectRootResolver,
  requireProjectRoot,
  requireString,
} from '../../../presentation/support.ts';
import { defaultPluginName } from './plugin-package-resolver.ts';
import type { InstallPluginCommandInput } from './install-plugin-input.ts';

/** Dependencies for the public `plugin install` command handler. */
export interface PluginInstallCommandDependencies {
  /** Application dependencies for installing a plugin workspace. */
  readonly installPluginDependencies: InstallPluginDependencies;
  /** Resolve the project root from flags or environment. */
  readonly resolveProjectRoot: ProjectRootResolver;
  /** Print completion lines. */
  readonly print?: (message: string) => void;
}

/** Create the public `plugin install` command. */
export function createPluginInstallCommand(
  dependencies: PluginInstallCommandDependencies,
): CliffyCommand {
  const print = dependencies.print ?? outputText;
  return new Command()
    .name('install')
    .description('Install a plugin workspace and register it with Aspire')
    .arguments('<kind:string>')
    .option('--name <name:string>', 'Plugin name (defaults to the package name without plugin-)')
    .option('--app <name:string>', 'Link an enabled web app (defaults to all enabled web apps)')
    .option('--service <name:string>', 'Link an enabled application service to the plugin API')
    .option('--port <port:number>', 'Plugin port override')
    .option('--service-refs <refs:string>', 'Comma-separated service references')
    .option('--plugin-refs <refs:string>', 'Comma-separated plugin references')
    .option('--db <engine:string>', 'Database engine or config key to provision or target')
    .option('--no-db', 'Skip database provisioning and DB wiring')
    .option('--saga-store-backend <backend:string>', 'Saga durable store backend: kv or database')
    .option('--samples', 'Scaffold plugin sample files', { default: true })
    .option('--no-samples', 'Skip plugin sample files')
    .option('--mcp', 'Scaffold the AI SkillLoaderPort-backed MCP tool', { default: false })
    .option('--skip-confirmation', 'Skip third-party plugin confirmation', { default: false })
    .option('--ci', 'Non-interactive mode', { default: false })
    .option('--dry-run', 'Preview plugin-owned scaffold changes without writing files', {
      default: false,
    })
    .option('--jsr-url <specifier:string>', 'Install the plugin from an explicit JSR package')
    .option('--local-path <path:string>', 'Install the plugin from a local package directory')
    .option(
      '--no-copy-source',
      'Generate a thin local-import stub instead of copying the official plugin source tree.',
    )
    .option('--project-root <path:string>', 'Project root directory')
    .option('--force', 'Overwrite generated files if they already exist', { default: false })
    .action(async (options: InstallPluginCommandInput, kind: string): Promise<void> => {
      await DEFAULT_TEMPLATE_REGISTRY.hydrate();
      const projectRoot = await requireProjectRoot(
        dependencies.resolveProjectRoot,
        options.projectRoot,
      );
      const pluginName = requireString(
        '--name',
        options.name ?? defaultPluginName(options.jsrUrl ?? kind),
      );
      const result = await installPlugin({
        kind,
        pluginName,
        app: options.app,
        service: options.service,
        port: options.port,
        serviceReferences: parseList(options.serviceRefs),
        pluginReferences: parseList(options.pluginRefs),
        db: typeof options.db === 'string' ? options.db : undefined,
        noDb: options.db === false,
        sagaStoreBackend: parseSagaStoreBackendOption(options.sagaStoreBackend),
        includeSamples: options.samples !== false,
        mcp: options.mcp === true,
        skipConfirmation: options.skipConfirmation ?? false,
        ci: options.ci ?? false,
        dryRun: options.dryRun ?? false,
        jsrUrl: options.jsrUrl,
        localPath: options.localPath,
        noCopySource: options.copySource === false,
        projectRoot,
        overwrite: options.force ?? false,
      }, {
        ...dependencies.installPluginDependencies,
        readEnvironment: dependencies.installPluginDependencies.readEnvironment ??
          ((key) => Deno.env.get(key)),
      });

      const plugin = result.plugin;
      if (plugin.hostPort === undefined) {
        print(
          `Installed ${plugin.kind} plugin "${plugin.configKey}". ` +
            'View its endpoint in the Aspire dashboard.',
        );
      } else {
        print(`Installed ${plugin.kind} plugin "${plugin.configKey}" on port ${plugin.hostPort}.`);
      }
      print(`Created ${plugin.scaffoldResult.filesCreated.length} plugin files.`);
      print(`Regenerated ${result.helperFiles.length} Aspire helper files.`);
      for (const drifted of result.pluginOwnedScaffold?.driftedFiles ?? []) {
        print(`Starter drift (preserved, not overwritten): ${drifted}`);
      }
      for (const warning of result.contributionWarnings ?? []) {
        print(`Warning: ${warning}`);
      }
      renderDoctorReport(result.browserAuthReport, print);
    });
}

function parseSagaStoreBackendOption(value: string | undefined): 'kv' | 'database' | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'kv' || normalized === 'database') return normalized;
  if (normalized === 'prisma') {
    throw new Error(
      'Invalid --saga-store-backend "prisma". Prisma saga stores have been removed; use --saga-store-backend database instead.',
    );
  }
  throw new Error(`Invalid --saga-store-backend "${value}". Expected kv or database.`);
}
