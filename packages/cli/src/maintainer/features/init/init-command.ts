import type { CliffyCommand } from '../../../kernel/presentation/command-types.ts';
import { outputText } from '../../../kernel/presentation/output/default-output.ts';
import { Command } from '@cliffy/command';
import {
  type DatabaseDriver,
  DB_DRIVERS,
  DB_ENGINE_CHOICES,
  type DbEngineChoice,
} from '../../../kernel/domain/db-engine.ts';
import type { EditorChoice } from '../../../kernel/domain/scaffold/workspace-config.ts';
import {
  type MaintainerInitDependencies,
  orchestrateMaintainerInit,
} from './orchestrate-maintainer-init.ts';
import { DEFAULT_STARTER_REGISTRY } from '../../../kernel/application/registries/starter-registry.ts';

const EDITOR_CHOICES: readonly EditorChoice[] = ['none', 'zed', 'vscode'];
const STARTER_IDS = DEFAULT_STARTER_REGISTRY.entries().map(([id]) => id);

/** Dependencies for the maintainer `init` command handler. */
export interface MaintainerInitCommandDependencies {
  /** Maintainer init application service dependencies. */
  readonly initDependencies: MaintainerInitDependencies;
  /** Print completion lines. */
  readonly print?: (message: string) => void;
}

function parseDbEngine(raw: string | undefined): DbEngineChoice | undefined {
  if (raw === undefined) return undefined;
  const normalized = raw.toLowerCase() as DbEngineChoice;
  if (!DB_ENGINE_CHOICES.includes(normalized)) {
    throw new Error(`--db must be one of: ${DB_ENGINE_CHOICES.join(', ')}`);
  }
  return normalized;
}

function parseDatabaseDriver(raw: string | undefined): DatabaseDriver | undefined {
  if (raw === undefined) return undefined;
  const normalized = raw.toLowerCase();
  if (normalized === 'prisma') {
    throw new Error(
      'Prisma scaffolding has been removed. NetScript scaffolds Drizzle ORM v1 by default; use `netscript db adopt` to migrate an existing Prisma database.',
    );
  }
  if (!(DB_DRIVERS as readonly string[]).includes(normalized)) {
    throw new Error(`--database-driver must be one of: ${DB_DRIVERS.join(', ')}`);
  }
  return normalized as DatabaseDriver;
}

function parseEditor(raw: string | undefined): EditorChoice | undefined {
  if (raw === undefined) return undefined;
  const normalized = raw.toLowerCase() as EditorChoice;
  if (!EDITOR_CHOICES.includes(normalized)) {
    throw new Error(`--editor must be one of: ${EDITOR_CHOICES.join(', ')}`);
  }
  return normalized;
}

/** Create the maintainer `init` command. */
export function createMaintainerInitCommand(
  dependencies: MaintainerInitCommandDependencies,
): CliffyCommand {
  const print = dependencies.print ?? outputText;
  return new Command()
    .name('init')
    .description('Scaffold a NetScript workspace from local monorepo sources')
    .arguments('<name:string>')
    .option('--app-name <name:string>', 'Frontend application name (kebab-case)')
    .option('--db <engine:string>', `Database engine (${DB_ENGINE_CHOICES.join(' | ')})`)
    .option(
      '--database-driver <driver:string>',
      `Database driver (${DB_DRIVERS.join(' | ')})`,
    )
    .option('--service [enabled:boolean]', 'Scaffold an example oRPC service', { default: false })
    .option('--service-name <name:string>', 'Example service name')
    .option('--model-name <name:string>', 'Domain model name for the scaffolded CRUD surface')
    .option('--service-port <port:number>', 'Example service port')
    .option('--cache [enabled:boolean]', 'Scaffold a shared cache resource')
    .option('--editor <editor:string>', `Editor config (${EDITOR_CHOICES.join(' | ')})`)
    .option('--no-aspire', 'Skip Aspire orchestration layer')
    .option('--no-git', 'Skip git init after scaffolding')
    .option('--force', 'Overwrite existing target directory', { default: false })
    .option('--ci', 'Non-interactive mode', { default: false })
    .option('--non-interactive', 'Run without prompting', { default: false })
    .option('-y, --yes', 'Accept defaults without prompting', { default: false })
    .option('--path <path:string>', 'Target directory for scaffold output')
    .option('--dry-run', 'Preview scaffold plan without writing files', { default: false })
    .option('--json', 'Emit a single machine-readable JSON result', { default: false })
    .option('--from <starter:string>', `Create the app from a starter (${STARTER_IDS.join(' | ')})`)
    .option(
      '--preset <code:string>',
      'UI preset code, local theme JSON file, theme/preset URL, or token preset id',
    )
    .action(async (options, name: string): Promise<void> => {
      if (options.from !== undefined) DEFAULT_STARTER_REGISTRY.require(options.from);
      const includeService = options.service === true ||
        options.serviceName !== undefined ||
        options.servicePort !== undefined;
      const result = await orchestrateMaintainerInit({
        name,
        appName: options.appName,
        path: options.path,
        editor: parseEditor(options.editor),
        force: options.force ?? false,
        ci: options.ci === true || options.nonInteractive === true,
        yes: options.yes ?? false,
        dryRun: options.dryRun ?? false,
        json: options.json ?? false,
        from: options.from,
        preset: options.preset,
        noGit: options.git === false,
        noAspire: options.aspire === false,
        dbEngine: parseDbEngine(options.db),
        databaseDriver: parseDatabaseDriver(options.databaseDriver),
        cache: options.cache,
        includeExampleService: includeService,
        serviceName: options.serviceName,
        modelName: options.modelName,
        servicePort: options.servicePort,
      }, dependencies.initDependencies);

      if (options.json === true) return;
      print(`Maintainer scaffold root: ${result.init.targetPath}`);
      print(`Monorepo root: ${result.sourceRoot}`);
      if (result.packageSync) {
        print(`Copied ${result.packageSync.packagesCopied} local packages.`);
      }
    });
}
