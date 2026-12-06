import { Command } from '@cliffy/command';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { updateUiTokensOnly } from '../../../../kernel/application/ui/theme/update-tokens-only.ts';
import { updateUiRegistry } from '../../../../kernel/application/ui/v2/registry-lifecycle.ts';
import type { UiRegistryDependencies } from '../../../../kernel/application/ui/v2/registry-client.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../presentation/support.ts';

interface UiUpdateCommandOptions {
  readonly projectRoot?: string;
  readonly app?: string;
  readonly tokensOnly?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
}

/** Create drift-safe `ui:update` with a `--tokens-only` managed-block upgrade path. */
export function createUiUpdateCommand(
  deps: {
    readonly installDependencies: UiRegistryDependencies;
    readonly resolveUiAppRoot: UiAppRootResolver;
    readonly print?: (message: string) => void;
  },
) {
  const print = deps.print ?? outputText;
  return new Command().name('ui:update').description('Update unmodified Fresh UI registry files')
    .arguments('[name:string]')
    .option('--project-root <path:string>', 'Project root directory')
    .option('--app <name:string>', 'Fresh app workspace name')
    .option(
      '--tokens-only',
      'Replace only the managed token block in assets/tokens.css while keeping local edits outside it',
      { default: false },
    )
    .option('--dry-run', 'Preview --tokens-only changes without writing files', { default: false })
    .option('--json', 'Emit machine-readable output for --tokens-only', { default: false })
    .action(async (options: UiUpdateCommandOptions, name?: string) => {
      const root = await requireUiAppRoot(deps.resolveUiAppRoot, {
        projectRoot: options.projectRoot,
        app: options.app,
      });
      if (options.tokensOnly) {
        const result = await updateUiTokensOnly(
          { root, name, dryRun: options.dryRun },
          deps.installDependencies,
        );
        if (options.json) {
          print(JSON.stringify(result, null, 2));
          return;
        }
        if (!result.changed) {
          print(`${result.target} is already up to date with ${result.theme}.`);
          return;
        }
        const verb = result.dryRun ? '[dry-run] Would update' : 'Updated';
        print(`${verb} managed token block in ${result.target} from ${result.theme}.`);
        print(
          `  tokens: +${result.addedTokens.length} added, ~${result.updatedTokens.length} updated, -${result.removedTokens.length} removed`,
        );
        if (result.preservedCustomCss) {
          print('  preserved: local token edits outside the managed block were kept intact.');
        }
        return;
      }
      if (options.dryRun) {
        throw new Error('--dry-run requires --tokens-only');
      }
      const result = await updateUiRegistry(root, name ? [name] : [], deps.installDependencies);
      for (const path of result.drifted) print(`drift\t${path}`);
      print(
        `Updated ${result.updated.length} files; ${result.drifted.length} require manual merge.`,
      );
    });
}
