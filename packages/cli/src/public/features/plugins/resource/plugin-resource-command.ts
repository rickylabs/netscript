/**
 * Cliffy command group for `netscript plugin resource add <plugin> <resource> --app <target>`.
 *
 * @module
 */

import { Command } from '@cliffy/command';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { type ProjectRootResolver, requireProjectRoot } from '../../../presentation/support.ts';
import { addPluginResource } from './add-plugin-resource.ts';
import type { PluginResourceProbePort } from './contracts.ts';

/** Dependencies for {@link createPluginResourceCommand}. */
export interface PluginResourceCommandDependencies {
  readonly fs: FileSystemPort;
  readonly resolveProjectRoot: ProjectRootResolver;
  readonly probeResource: PluginResourceProbePort;
  readonly print?: (message: string) => void;
}

interface ResourceAddCommandOptions {
  readonly app?: string;
  readonly dryRun?: boolean;
  readonly projectRoot?: string;
}

/** Create the public `plugin resource` command group. */
export function createPluginResourceCommand(
  dependencies: PluginResourceCommandDependencies,
): CliffyCommand {
  const print = dependencies.print ?? outputText;

  const add = new Command()
    .name('add')
    .description('Copy an app-owned frontend starter resource from an installed plugin')
    .arguments('<plugin:string> <resource:string> [...args:string]')
    .option(
      '--app <target:string>',
      'Target frontend application name in NetScript.Apps or workspace-relative path (for example web, apps/web, or .)',
    )
    .option('--dry-run', 'Preview planned starter files and drift without writing files', {
      default: false,
    })
    .option('--project-root <path:string>', 'Project root directory')
    .action(
      async (
        options: ResourceAddCommandOptions,
        plugin: string,
        resource: string,
        ...args: string[]
      ): Promise<void> => {
        const projectRoot = await requireProjectRoot(
          dependencies.resolveProjectRoot,
          options.projectRoot,
        );
        const result = await addPluginResource(
          {
            projectRoot,
            plugin,
            resource,
            app: options.app,
            args,
            dryRun: options.dryRun === true,
          },
          {
            fs: dependencies.fs,
            probeResource: dependencies.probeResource,
          },
        );

        for (const file of result.files) {
          if (file.status === 'created') {
            const verb = result.dryRun ? 'Planned starter' : 'Created starter';
            print(
              `${verb}: ${file.path} (${result.packageName}@${result.version}, resource: ${result.resource})`,
            );
          } else if (file.status === 'clean') {
            print(
              `Clean starter (unchanged): ${file.path} (${file.provenance.plugin}@${file.provenance.version}, resource: ${file.provenance.resource})`,
            );
          } else {
            const reason = file.reason ?? 'local-edit';
            print(
              `Drift detected (preserved, not overwritten): ${file.path} (${reason})`,
            );
          }
        }
      },
    );

  return new Command()
    .name('resource')
    .description('Add app-owned starter resources declared by installed plugins')
    .action(function () {
      this.showHelp();
    })
    .command('add', add);
}
