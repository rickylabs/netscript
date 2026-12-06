import { Command } from '@cliffy/command';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { updateUiTokensOnly } from '../../../../kernel/application/tokens/update-tokens-only.ts';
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
          `  tokens: +${result.addedTokens.length} added, ~${result.updatedTokens.length} updated, -${result.removedTokens.length} removed, ${result.keptTokens.length} kept`,
        );
        if (result.keptTokens.length > 0) {
          const preview = result.keptTokens.slice(0, 8).join(', ');
          const extra = result.keptTokens.length > 8
            ? ` (+${result.keptTokens.length - 8} more)`
            : '';
          print(`  kept local overrides: ${preview}${extra}`);
          print(
            '  note: local overrides outside the managed block are reported as `cannot verify` by `netscript tokens check`. Apply brand colors with `netscript ui:theme --primary <color>`, or move custom overrides into `tokens/semantic.tokens.json` and run `netscript tokens build`, then remove the inline overrides from `assets/tokens.css`.',
          );
        }
        if (result.updatedTokens.length > 0) {
          const preview = result.updatedTokens.slice(0, 8).join(', ');
          const extra = result.updatedTokens.length > 8
            ? ` (+${result.updatedTokens.length - 8} more)`
            : '';
          print(`  updated managed tokens: ${preview}${extra}`);
        }
        if (result.removedTokens.length > 0) {
          const preview = result.removedTokens.slice(0, 8).join(', ');
          const extra = result.removedTokens.length > 8
            ? ` (+${result.removedTokens.length - 8} more)`
            : '';
          print(`  removed managed tokens: ${preview}${extra}`);
        }
        if (result.preservedCustomCss && result.keptTokens.length === 0) {
          print('  preserved: app-owned CSS outside the managed block was kept intact.');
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
