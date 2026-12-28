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
import type {
  AdoptPreflightReport,
  AdoptPrismaDatabasePorts,
} from '../../../../kernel/application/database/adopt-prisma-database.ts';
import type {
  AdoptSchemaPlan,
  CatalogDifference,
} from '../../../../kernel/application/database/adopt-schema-plan.ts';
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

function describeDifference({ table, part, actual }: CatalogDifference): string {
  const name = [...(table === undefined ? [] : [`"${table}"`]), ...(part ? [part] : [])].join(' ');
  return actual === undefined || actual === 'table' ? name : `${name}: ${actual}`;
}

function describeSchema(schema: AdoptSchemaPlan): readonly string[] {
  const list = (title: string, items: readonly string[]): readonly string[] =>
    items.length === 0 ? [] : [`\n${title}`, ...items.map((item) => `  ${item}`)];
  return [
    ...list(
      `Models to convert (${schema.models.length}):`,
      schema.models.map(({ file, model, table }) => `${model} -> "${table}" (${file})`),
    ),
    ...list('Definitions taken from the database:', schema.fromDatabase.map(describeDifference)),
    ...list('Only in the database, unchanged:', schema.onlyInDatabase.map(describeDifference)),
    ...list('Extensions that a new database needs:', schema.extensions),
    ...list('Files:', schema.changes.map(({ file, action }) => `${action} ${file}`)),
  ];
}

/** Format the plan that a person confirms: lock notice, exact SQL, models, and files. */
export function formatAdoptConfirmationSummary(
  preflight: AdoptPreflightReport,
  schema?: AdoptSchemaPlan,
): string {
  const ready = preflight.spaces.filter((s) => s.status === 'ready');
  const lines: string[] = [
    `Adoption plan for target "${preflight.target}" (${ready.length} space(s)):`,
    ...(ready.length > 0 ? [`LOCK NOTICE: ${preflight.lockNotice}`] : []),
  ];
  for (const space of ready) {
    lines.push(
      `\n-- Space ${space.spaceId} (${space.plannedSql.length} statement(s)):`,
    );
    for (const stmt of space.plannedSql) {
      lines.push(`  ${stmt.replace(/\s+/g, ' ').trim()};`);
    }
    for (const { table, definition } of space.keptDefinitions ?? []) {
      lines.push(`  Stays on the table: "${table}" ${definition}`);
    }
    for (const { table, definition } of space.droppedDefinitions ?? []) {
      lines.push(`  Goes with a column that the space does not have: "${table}" ${definition}`);
    }
  }
  return [...lines, ...(schema ? describeSchema(schema) : [])].join('\n');
}

/** Create `netscript db adopt`. */
export function createDbAdoptCommand(
  deps: DbOperationCommandDependencies,
  confirmOverride?: AdoptPrismaDatabasePorts['confirm'],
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
      'Show the SQL, the models to convert and the files without changing anything',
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
        (async (preflight: AdoptPreflightReport, schema?: AdoptSchemaPlan): Promise<boolean> => {
          const changes = [
            ...preflight.spaces.filter(({ status }) => status === 'ready')
              .map(({ spaceId }) => spaceId),
            ...(schema && schema.models.length > 0 ? ['public'] : []),
          ];
          const files = schema?.changes.length ?? 0;
          if (changes.length === 0 && files === 0) return true;
          if (!(deps.isInteractive?.() ?? false)) return false;
          outputText(formatAdoptConfirmationSummary(preflight, schema));
          return await Confirm.prompt({
            message: `Adopt space(s) [${
              changes.join(', ')
            }] on "${preflight.target}" and change ${files} file(s)?`,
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
