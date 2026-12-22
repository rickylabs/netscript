/**
 * @module public/features/db/operations/adopt-db-command
 *
 * Presentation Cliffy command for `netscript db adopt` (0.0.x Prisma -> Drizzle PG 18).
 * Confines interactive `@cliffy/prompt` confirmation strictly to presentation.
 */

import { Command } from '@cliffy/command';
import { Confirm } from '@cliffy/prompt';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import type { AdoptPreflightReport } from '../../../../kernel/adapters/database/drizzle/adopt-reconciler.ts';
import type { DbOperationCommandDependencies } from './db-operation-command.ts';
import { executeDrizzleAdoptCli } from './drizzle-cli-runtime.ts';

interface AdoptDbOptions {
  readonly db?: string;
  readonly target?: string;
  readonly projectRoot?: string;
  readonly url?: string;
  readonly dryRun?: boolean;
  readonly yes?: boolean;
  readonly skipWorkspaceCutover?: boolean;
  readonly json?: boolean;
}

/** Create `netscript db adopt`. */
export function createDbAdoptCommand(
  deps: DbOperationCommandDependencies,
  confirmOverride?: (preflight: AdoptPreflightReport) => Promise<boolean>,
): CliffyCommand {
  return new Command()
    .name('adopt')
    .description('Adopt an existing 0.0.x Prisma PostgreSQL database into Drizzle PG 18 spaces')
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option('--project-root <path:string>', 'Project root directory')
    .option('--url <url:string>', 'Explicit PostgreSQL owner connection URL override')
    .option('--dry-run', 'Run Phase 0 preflight only without mutating database or files', {
      default: false,
    })
    .option('-y, --yes', 'Confirm adoption without interactive prompt', { default: false })
    .option('--skip-workspace-cutover', 'Adopt database spaces without modifying workspace files', {
      default: false,
    })
    .option('--json', 'Emit a single machine-readable JSON document', { default: false })
    .action(async (options: AdoptDbOptions): Promise<void> => {
      const confirm = confirmOverride ??
        (async (preflight: AdoptPreflightReport): Promise<boolean> => {
          const ready = preflight.spaces.filter((s) => s.status === 'ready').map((s) => s.spaceId);
          if (ready.length === 0) return true;
          const interactive = deps.isInteractive?.() ?? false;
          if (!interactive) return false;
          return await Confirm.prompt({
            message: `Adopt plugin space(s) [${ready.join(', ')}] on target "${preflight.target}"?`,
            default: false,
          });
        });

      await executeDrizzleAdoptCli({
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: options.target ?? options.db,
        url: options.url,
        dryRun: options.dryRun,
        yes: options.yes,
        skipWorkspaceCutover: options.skipWorkspaceCutover,
        json: options.json,
        confirm,
      });
    });
}
