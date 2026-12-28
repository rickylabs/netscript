import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
/**
 * @module public/features/db/migrate/migrate-db-command
 */

import { Command } from '@cliffy/command';
import { CliCommand } from '../../../../kernel/application/abstracts/cli-command.ts';
import {
  type DbOperationCommandDependencies,
  exitWithCode,
  runDbOperation,
} from '../operations/db-operation-command.ts';

/** Public `db migrate` command owner. */
export class MigrateDbCommand extends CliCommand<CliffyCommand> {
  readonly id = 'public.db.migrate';

  constructor(private readonly dependencies: DbOperationCommandDependencies) {
    super();
  }

  define(): CliffyCommand {
    return new Command()
      .name('migrate')
      .description('Apply database migrations')
      .option('--db <target:string>', 'Database target (config key, database name, or "all")')
      .option('--target <target:string>', 'Alias for --db')
      .option('--project-root <path:string>', 'Project root directory')
      .option('--mode <mode:string>', 'Execution routing mode (auto | aspire | direct)')
      .option('--url <url:string>', 'Explicit database connection URL override')
      .option('--json', 'Emit a single machine-readable JSON document', { default: false })
      .option('--name <name:string>', 'Migration name')
      .option(
        '--expected-digest <digest:string>',
        'Approved migration plan SHA-256 digest required before applying',
      )
      .option(
        '--expected-target <target:string>',
        'Approved credential-free physical target fingerprint',
      )
      .action(async (options: {
        readonly db?: string;
        readonly target?: string;
        readonly projectRoot?: string;
        readonly mode?: string;
        readonly url?: string;
        readonly json?: boolean;
        readonly name?: string;
        readonly expectedDigest?: string;
        readonly expectedTarget?: string;
      }): Promise<void> => {
        const code = await runDbOperation('migrate', {
          db: options.db,
          target: options.target,
          projectRoot: options.projectRoot,
          mode: options.mode,
          url: options.url,
          json: options.json,
          migrationName: options.name,
          expectedDigest: options.expectedDigest,
          expectedTarget: options.expectedTarget,
        }, this.dependencies);
        exitWithCode(code);
      });
  }
}

/** Create the public `db migrate` command. */
export function createDbMigrateCommand(
  dependencies: DbOperationCommandDependencies,
): CliffyCommand {
  return new MigrateDbCommand(dependencies).define();
}
