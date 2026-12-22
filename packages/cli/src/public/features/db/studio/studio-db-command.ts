import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
/**
 * @module public/features/db/studio/studio-db-command
 */

import { Command } from '@cliffy/command';
import { CliCommand } from '../../../../kernel/application/abstracts/cli-command.ts';
import {
  type DbOperationCommandDependencies,
  exitWithCode,
  runDbOperation,
} from '../operations/db-operation-command.ts';

/** Public `db studio` command owner. */
export class StudioDbCommand extends CliCommand<CliffyCommand> {
  readonly id = 'public.db.studio';

  constructor(private readonly dependencies: DbOperationCommandDependencies) {
    super();
  }

  define(): CliffyCommand {
    return new Command()
      .name('studio')
      .description('Open database studio (PgWeb on Drizzle PostgreSQL; Prisma Studio on Prisma)')
      .option('--db <target:string>', 'Database target (config key or database name)')
      .option('--target <target:string>', 'Alias for --db')
      .option('--project-root <path:string>', 'Project root directory')
      .option('--tool <tool:string>', 'Studio tool override (pgweb | drizzle-studio)')
      .option('--mode <mode:string>', 'Execution routing mode (auto | aspire | direct)')
      .option('--json', 'Emit a single machine-readable JSON document', { default: false })
      .action(async (options: {
        readonly db?: string;
        readonly target?: string;
        readonly projectRoot?: string;
        readonly tool?: string;
        readonly mode?: string;
        readonly json?: boolean;
      }): Promise<void> => {
        const code = await runDbOperation('studio', {
          db: options.db,
          target: options.target,
          projectRoot: options.projectRoot,
          tool: options.tool,
          mode: options.mode,
          json: options.json,
        }, this.dependencies);
        exitWithCode(code);
      });
  }
}

/** Create the public `db studio` command. */
export function createDbStudioCommand(
  dependencies: DbOperationCommandDependencies,
): CliffyCommand {
  return new StudioDbCommand(dependencies).define();
}
