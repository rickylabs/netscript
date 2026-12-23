import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { Command } from '@cliffy/command';
import { ScaffoldCommand } from '../../../../kernel/presentation/abstracts/scaffold-command.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../kernel/application/registries/template-registry.ts';
import { type DatabaseDriver, DB_DRIVERS } from '../../../../kernel/domain/db-engine.ts';
import {
  readProcessEnv,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { addDb, type AddDbDependencies } from './add-db.ts';
import type { AddDbCommandInput } from './add-db-input.ts';
import { assertGovernedDbPolicy } from '../operations/governed-db-policy.ts';

/** Dependencies for the public `db add` command handler. */
export interface DbAddCommandDependencies {
  /** Application dependencies for adding a database workspace. */
  readonly addDbDependencies: AddDbDependencies;
  /** Convert an optional project-root flag into the absolute root. */
  readonly resolvePath: (path?: string) => string;
  /** Print completion lines. */
  readonly print?: (message: string) => void;
}

/** Public `db add` command definition owner. */
export class AddDbCommand extends ScaffoldCommand<CliffyCommand> {
  readonly id = 'public.db.add';
  protected readonly scaffoldSubject = 'database workspace';

  constructor(private readonly dependencies: DbAddCommandDependencies) {
    super();
  }

  define(): CliffyCommand {
    const print = this.dependencies.print ?? outputText;
    return new Command()
      .name('add')
      .description('Add a database workspace to an existing project')
      .arguments('<engine:string>')
      .option('--name <key:string>', 'Config key for the database')
      .option(
        '--database-driver <driver:string>',
        `Database driver (${DB_DRIVERS.join(' | ')})`,
      )
      .option('--project-root <path:string>', 'Project root directory')
      .option('--force', 'Overwrite existing database workspace files', { default: false })
      .action(async (options: AddDbCommandInput, engine: string): Promise<void> => {
        assertGovernedDbPolicy({
          path: ['db', 'add'],
          env: readProcessEnv(),
        });
        await DEFAULT_TEMPLATE_REGISTRY.hydrate();
        const rawDriver = options.databaseDriver?.toLowerCase();
        if (rawDriver === 'prisma') {
          throw new Error(
            'Prisma scaffolding has been removed. NetScript scaffolds Drizzle ORM v1 by default; use `netscript db adopt` to migrate an existing Prisma database.',
          );
        }
        if (rawDriver !== undefined && !(DB_DRIVERS as readonly string[]).includes(rawDriver)) {
          throw new Error(`--database-driver must be one of: ${DB_DRIVERS.join(', ')}`);
        }
        const result = await addDb({
          engine,
          driver: rawDriver as DatabaseDriver | undefined,
          configKey: options.name,
          projectRoot: this.dependencies.resolvePath(options.projectRoot),
          overwrite: options.force ?? false,
        }, this.dependencies.addDbDependencies);

        print(`Added ${engine} database "${result.scaffold.configKey}".`);
        print(`Created ${result.scaffold.scaffoldResult.filesCreated.length} database files.`);
        print(`Regenerated ${result.appHostHelpers.length} Aspire helper files.`);
      });
  }
}

/** Create the public `db add` command. */
export function createDbAddCommand(
  dependencies: DbAddCommandDependencies,
): CliffyCommand {
  return new AddDbCommand(dependencies).define();
}
