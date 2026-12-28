import { Command } from '@cliffy/command';
import { join, resolve } from '@std/path';
import { resolveUiAppRoot } from '../../../../kernel/application/ui/resolve-ui-app-root.ts';
import { CliCommand } from '../../../../kernel/application/abstracts/cli-command.ts';
import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import type { GeneratedSourceFormatterPort } from '../../../../kernel/ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../presentation/support.ts';
import {
  createBuiltInAppCodemod,
  MigrateUiAppUseCase,
  MigrateUiVariantsUseCase,
} from './migrate-ui-variants-use-case.ts';

/** Services supplied by the public composition root. */
export interface MigrateUiCommandDependencies {
  readonly fs: FileSystemPort;
  readonly formatter?: GeneratedSourceFormatterPort;
  readonly resolveUiAppRoot: UiAppRootResolver;
  readonly print?: (message: string) => void;
}

interface MigrateUiSubcommandOptions {
  readonly projectRoot?: string;
  readonly app?: string;
  readonly dryRun?: boolean;
}

/** Public migration command edge; app resolution and IO stay injected. */
export class MigrateUiCommand extends CliCommand<CliffyCommand> {
  readonly id = 'public.ui.migrate';
  constructor(private readonly deps: MigrateUiCommandDependencies) {
    super();
  }

  private async resolveTargetAppRoot(options: MigrateUiSubcommandOptions): Promise<string> {
    let appRoot = await requireUiAppRoot(this.deps.resolveUiAppRoot, options);
    // The shared resolver treats an explicit root as final. Resolve a selected workspace
    // through the same application resolver again so sibling apps cannot be rewritten.
    if (await this.deps.fs.exists(join(appRoot, 'apps'))) {
      const workspaceRoot = appRoot;
      appRoot = await requireUiAppRoot((input) =>
        resolveUiAppRoot(input, {
          fs: this.deps.fs,
          cwd: () => workspaceRoot,
          resolvePath: (path) => resolve(workspaceRoot, path),
          resolveWorkspaceRoot: () => Promise.resolve(workspaceRoot),
        }), { app: options.app });
    }
    return appRoot;
  }

  private printReport(
    print: (message: string) => void,
    report: {
      readonly changed: readonly string[];
      readonly dryRun: boolean;
      readonly notes?: readonly string[];
    },
  ): void {
    for (const path of report.changed) {
      print(`${report.dryRun ? 'would migrate' : 'migrated'}\t${path}`);
    }
    for (const note of report.notes ?? []) {
      print(`note\t${note}`);
    }
    print(`${report.dryRun ? 'Would migrate' : 'Migrated'} ${report.changed.length} files.`);
  }

  define(): CliffyCommand {
    const print = this.deps.print ?? outputText;
    const subcommand = (
      description: string,
      run: (appRoot: string, dryRun?: boolean) => Promise<{
        readonly changed: readonly string[];
        readonly dryRun: boolean;
        readonly notes?: readonly string[];
      }>,
    ): CliffyCommand =>
      new Command()
        .description(description)
        .option('--project-root <path:string>', 'Workspace or Fresh app root')
        .option('--app <name:string>', 'Fresh app workspace name')
        .option('--dry-run', 'Preflight and list changes without writing')
        .action(async (options: MigrateUiSubcommandOptions) => {
          const appRoot = await this.resolveTargetAppRoot(options);
          const result = await run(appRoot, options.dryRun);
          this.printReport(print, result);
        });

    return new Command()
      .name('ui:migrate')
      .description(
        'Migrate app-owned Fresh UI copies and Fresh runtime code ' +
          '(temporary: only the beta versions have these commands)',
      )
      .action(function () {
        this.showHelp();
      })
      .command(
        'variants',
        subcommand(
          'Migrate 0.0.8 Utility modifiers and anatomy to data attributes',
          (appRoot, dryRun) =>
            new MigrateUiVariantsUseCase(this.deps.fs, this.deps.formatter).execute({
              appRoot,
              dryRun,
            }),
        ),
      )
      .command(
        'charts',
        subcommand(
          'Move copied charts to @netscript/charts and list data choices to review',
          (appRoot, dryRun) =>
            new MigrateUiAppUseCase(this.deps.fs, this.deps.formatter).execute({
              appRoot,
              codemod: createBuiltInAppCodemod('charts'),
              dryRun,
            }),
        ),
      )
      .command(
        'preact11',
        subcommand(
          'Migrate app-owned JSX types, sidebar links, and pins to Preact 11',
          (appRoot, dryRun) =>
            new MigrateUiAppUseCase(this.deps.fs, this.deps.formatter).execute({
              appRoot,
              codemod: createBuiltInAppCodemod('preact11'),
              dryRun,
            }),
        ),
      )
      .command(
        'fresh3',
        subcommand(
          'Migrate a Fresh 2 app to @netscript/fresh Fresh 3 and Nitro .output/',
          (appRoot, dryRun) =>
            new MigrateUiAppUseCase(this.deps.fs, this.deps.formatter).execute({
              appRoot,
              codemod: createBuiltInAppCodemod('fresh3'),
              dryRun,
            }),
        ),
      );
  }
}

/** Create `ui:migrate` (`variants`, `charts`, `preact11`, `fresh3`) without changing registry commands. */
export function createUiMigrateCommand(deps: MigrateUiCommandDependencies): CliffyCommand {
  return new MigrateUiCommand(deps).define();
}
