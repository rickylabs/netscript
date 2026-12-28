import { Command } from '@cliffy/command';

import { FRAMEWORK_VERBS } from './dispatch/dispatch-plugin-verb.ts';
import { createPluginVerbCommand } from './dispatch/plugin-verb-command.ts';
import type { FrameworkVerb } from './dispatch/dispatch-plugin-verb.ts';
import { createPluginInstallCommand } from './install/install-plugin-command.ts';
import { createDoctorPluginCommand } from './doctor/doctor-plugin-command.ts';
import { createHostPluginCommand } from './host/host-plugin-command.ts';
import { createPluginDbCommand } from './host/plugin-db-command.ts';
import { createInfoPluginCommand } from './info/info-plugin-command.ts';
import { createPluginListCommand } from './list/list-plugins-command.ts';
import { createNewPluginCommand } from './new/new-plugin-command.ts';
import { createRemovePluginCommand } from './remove/remove-plugin-command.ts';
import { createPluginResourceCommand } from './resource/mod.ts';
import { createPluginScaffoldCommand } from './scaffold/scaffold-plugin-command.ts';
import { createUpdatePluginCommand } from './update/update-plugin-command.ts';
import { createAddPluginItemCommand } from './item/add-plugin-item-command.ts';
import type { PublicCommandDependencies } from '../root/public-command-dependencies.ts';
import { createAiPluginCommand } from './ai/ai-plugin-command.ts';
import { createAuthPluginCommand } from './auth/auth-plugin-command.ts';

const CONCRETE_VERBS = new Set<FrameworkVerb>([
  'install',
  'sync',
  'info',
  'update',
  'remove',
  'doctor',
]);

/** Create the public plugin command group. */
export function createPluginCommand(
  dependencies: PublicCommandDependencies,
) {
  const command = new Command()
    .name('plugin')
    .description('Manage NetScript plugins')
    .action(function () {
      this.showHelp();
    })
    .command(
      'list',
      createPluginListCommand({ loadConfig: dependencies.loadConfig }),
    )
    .command(
      'new',
      createNewPluginCommand({
        newPluginDependencies: dependencies.newPluginDependencies,
        resolveProjectRoot: dependencies.resolveProjectRoot,
        workspaceMutator: dependencies.pluginInstallDependencies.workspaceMutator,
      }),
    )
    .command(
      'scaffold',
      createPluginScaffoldCommand({
        scaffoldDependencies: dependencies.pluginScaffoldDependencies,
        resolveProjectRoot: dependencies.resolveProjectRoot,
      }),
    )
    .command(
      'install',
      createPluginInstallCommand({
        installPluginDependencies: dependencies.pluginInstallDependencies,
        resolveProjectRoot: dependencies.resolveProjectRoot,
      }),
    )
    .command(
      'ai',
      createAiPluginCommand({
        resolveProjectRoot: dependencies.resolveProjectRoot,
        processRunner: dependencies.process,
      }),
    )
    .command(
      'sync',
      createHostPluginCommand(dependencies.pluginHostDependencies),
    )
    .command(
      'info',
      createInfoPluginCommand({
        resolveProjectRoot: dependencies.resolveProjectRoot,
        processRunner: dependencies.process,
        dispatch: async (verb, pkg, args, options) => {
          await dependencies.pluginDispatchDependencies.dispatchPort.dispatch({
            verb,
            pkg,
            args,
            projectRoot: options.projectRoot,
            processRunner: options.processRunner,
          });
        },
      }),
    )
    .command(
      'update',
      createUpdatePluginCommand({
        projectStage: dependencies.projectStage,
        resolveProjectRoot: dependencies.resolveProjectRoot,
        installPluginDependencies: dependencies.pluginInstallDependencies,
        registryDependencies: dependencies.generatePluginRegistriesCommandDependencies,
      }),
    )
    .command(
      'remove',
      createRemovePluginCommand({
        removePluginDependencies: dependencies.pluginRemoveDependencies,
        resolveProjectRoot: dependencies.resolveProjectRoot,
      }),
    )
    .command(
      'resource',
      createPluginResourceCommand(dependencies.pluginResourceDependencies),
    )
    .command(
      'doctor',
      createDoctorPluginCommand({
        ...dependencies.pluginDoctorDependencies,
        resolveProjectRoot: dependencies.resolveProjectRoot,
      }),
    )
    .command('item-add', createAddPluginItemCommand(dependencies))
    .command(
      'auth',
      createAuthPluginCommand({
        fs: dependencies.fs,
        resolveProjectRoot: dependencies.resolveProjectRoot,
        sessions: dependencies.authSessionHttp,
        regenerateAspire: dependencies.authRegenerateAspire,
      }),
    )
    .command(
      'db',
      createPluginDbCommand({ cwd: dependencies.dbOperationDependencies.cwd }),
    );

  for (
    const verb of FRAMEWORK_VERBS.filter((candidate) => !CONCRETE_VERBS.has(candidate))
  ) {
    command.command(
      verb,
      createPluginVerbCommand({
        verb,
        resolveProjectRoot: dependencies.resolveProjectRoot,
        processRunner: dependencies.process,
        dispatch: async (verb, pkg, args, options) => {
          await dependencies.pluginDispatchDependencies.dispatchPort.dispatch({
            verb,
            pkg,
            args,
            projectRoot: options.projectRoot,
            processRunner: options.processRunner,
          });
        },
      }),
    );
  }

  return command;
}
