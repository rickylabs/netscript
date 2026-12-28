/**
 * @module public/features/db/operations/adopt-db-command
 *
 * Presentation Cliffy command for `netscript db adopt` (0.0.x Prisma -> Drizzle PG 18).
 * Confines interactive `@cliffy/prompt` confirmation strictly to presentation, displaying
 * exact reconciliation SQL and PostgreSQL `ACCESS EXCLUSIVE` lock/rewrite notices first.
 */

import { Command } from '@cliffy/command';
import { Confirm } from '@cliffy/prompt';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import type { AdoptPreflightReport } from '../../../../kernel/application/database/adopt-prisma-database.ts';
import {
  assertNoConflictingTargetFlags,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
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

/** Format the pre-confirmation summary including lock notice and exact SQL per ready space. */
export function formatAdoptConfirmationSummary(
  preflight: AdoptPreflightReport,
): string {
  const ready = preflight.spaces.filter((s) => s.status === 'ready');
  const lines: string[] = [
    `Adoption plan for target "${preflight.target}" (${ready.length} space(s)):`,
    `LOCK NOTICE: ${preflight.lockNotice}`,
  ];
  for (const space of ready) {
    lines.push(
      `\n-- Space ${space.spaceId} (${space.plannedSql.length} statement(s)):`,
    );
    for (const stmt of space.plannedSql) {
      lines.push(`  ${stmt.replace(/\s+/g, ' ').trim()};`);
    }
  }
  return lines.join('\n');
}

/** Create `netscript db adopt`. */
export function createDbAdoptCommand(
  deps: DbOperationCommandDependencies,
  confirmOverride?: (preflight: AdoptPreflightReport) => Promise<boolean>,
): CliffyCommand {
  return new Command()
    .name('adopt')
    .description(
      'Adopt an existing 0.0.x Prisma PostgreSQL database into Drizzle PG 18 spaces',
    )
    .option('--db <target:string>', 'Database target key')
    .option('--target <target:string>', 'Alias for --db')
    .option('--project-root <path:string>', 'Project root directory')
    .option(
      '--url <url:string>',
      'Explicit PostgreSQL owner connection URL override',
    )
    .option(
      '--dry-run',
      'Run Phase 0 preflight only without mutating database or files',
      {
        default: false,
      },
    )
    .option('-y, --yes', 'Confirm adoption without interactive prompt', {
      default: false,
    })
    .option(
      '--skip-workspace-cutover',
      'Adopt database spaces without modifying workspace files',
      {
        default: false,
      },
    )
    .option('--json', 'Emit a single machine-readable JSON document', {
      default: false,
    })
    .action(async (options: AdoptDbOptions): Promise<void> => {
      const confirm = confirmOverride ??
        (async (preflight: AdoptPreflightReport): Promise<boolean> => {
          const ready = preflight.spaces.filter((s) => s.status === 'ready')
            .map((s) => s.spaceId);
          if (ready.length === 0) return true;
          const interactive = deps.isInteractive?.() ?? false;
          if (!interactive) return false;
          outputText(formatAdoptConfirmationSummary(preflight));
          return await Confirm.prompt({
            message: `Apply the above SQL and adopt space(s) [${
              ready.join(', ')
            }] on "${preflight.target}"?`,
            default: false,
          });
        });

      await executeDrizzleAdoptCli({
        projectRoot: options.projectRoot ?? deps.cwd(),
        target: assertNoConflictingTargetFlags(options.db, options.target),
        url: options.url,
        dryRun: options.dryRun,
        yes: options.yes,
        skipWorkspaceCutover: options.skipWorkspaceCutover,
        json: options.json,
        confirm,
      });
    });
}
