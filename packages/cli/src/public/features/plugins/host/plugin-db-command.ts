/**
 * @module public/features/plugins/host/plugin-db-command
 *
 * Presentation command group for `netscript plugin db emit [--verify]`.
 */

import { Command } from '@cliffy/command';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import { emitPluginDbSpace } from '../../../../kernel/application/database/emit-plugin-db-space.ts';
import { executePluginSpaceEmit } from '../../../../kernel/adapters/database/drizzle/plugin-emit-adapter.ts';
import {
  DB_CLI_EXIT_CODES,
  DbCliExitError,
} from '../../../../kernel/domain/errors/db-cli-exit-codes.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';

/** Dependencies for `netscript plugin db`. */
export interface PluginDbCommandDependencies {
  readonly cwd: () => string;
}

interface PluginDbEmitOptions {
  readonly plugin?: string;
  readonly dialect?: string;
  readonly emission?: string;
  readonly verify?: boolean;
  readonly json?: boolean;
}

/** Create `netscript plugin db` command group with `emit` subcommand. */
export function createPluginDbCommand(deps: PluginDbCommandDependencies): CliffyCommand {
  const emitCommand = new Command()
    .name('emit')
    .description('Emit or verify deterministic Drizzle plugin space artifacts from emission.ts')
    .option(
      '--plugin <path:string>',
      'Plugin root directory (defaults to current working directory)',
    )
    .option('--dialect <dialect:string>', 'Target database dialect', { default: 'postgres' })
    .option('--emission <path:string>', 'Explicit path to emission.ts')
    .option('--verify', 'Check committed generated files without writing (exit 4 on drift)', {
      default: false,
    })
    .option('--json', 'Emit a single machine-readable JSON document', { default: false })
    .action(async (options: PluginDbEmitOptions): Promise<void> => {
      const outcome = await emitPluginDbSpace(
        {
          pluginRoot: options.plugin ?? deps.cwd(),
          dialect: options.dialect ?? 'postgres',
          emissionPath: options.emission,
          verify: options.verify === true,
        },
        { execute: executePluginSpaceEmit },
      );

      if (options.json) {
        outputText(JSON.stringify(outcome));
      } else if (outcome.ok) {
        outputText(
          outcome.mode === 'verify'
            ? `plugin db emit --verify (${outcome.spaceId}): OK (${outcome.files.length} files clean).`
            : `plugin db emit (${outcome.spaceId}): wrote ${outcome.files.join(', ')}.`,
        );
      } else {
        outputText(
          `plugin db emit --verify (${outcome.spaceId}): drift in ${
            outcome.driftedFiles.join(', ')
          }.`,
        );
      }

      if (outcome.exitCode !== DB_CLI_EXIT_CODES.OK) {
        throw new DbCliExitError(
          outcome.exitCode,
          `Plugin database space "${outcome.spaceId}" differs from emission.ts`,
          { silent: options.json === true },
        );
      }
    });

  return new Command()
    .name('db')
    .description('Manage plugin database spaces')
    .action(function () {
      this.showHelp();
    })
    .command('emit', emitCommand);
}
