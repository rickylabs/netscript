import { Command } from '@cliffy/command';
import { applyUiPreset } from '../../../../kernel/application/ui/v2/presets/apply-preset.ts';
import type { UiRegistryDependencies } from '../../../../kernel/application/ui/v2/registry-client.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../presentation/support.ts';

/** Create the app-owned preset operation with injected registry/token edges. */
export function createUiApplyCommand(deps: {
  readonly installDependencies: UiRegistryDependencies;
  readonly resolveUiAppRoot: UiAppRootResolver;
  readonly print?: (message: string) => void;
}) {
  const print = deps.print ?? outputText;
  return new Command()
    .name('ui:apply')
    .description('Apply a theme code, token preset, font, or component style to a Fresh app')
    .option('--project-root <path:string>', 'Project root directory')
    .option('--app <name:string>', 'Fresh app workspace name')
    .option(
      '--preset <code:string>',
      'Theme code (ns2_…), share URL, local theme JSON file, theme/preset URL, or token preset id',
      {
        required: true,
      },
    )
    .option('--only <parts:string>', 'Limit changes to theme, font, or theme,font')
    .option(
      '--force',
      'Replace assets/tokens.css even if a brand block or app-owned markers cannot be preserved',
      { default: false },
    )
    .option('--json', 'Emit structured application results')
    .action(async (options) => {
      const root = await requireUiAppRoot(deps.resolveUiAppRoot, options);
      const result = await applyUiPreset(
        { root, preset: options.preset, only: options.only, force: options.force },
        deps.installDependencies,
      );
      if (options.json) print(JSON.stringify(result, null, 2));
      else {
        const warnings = 'warnings' in result ? result.warnings ?? [] : [];
        for (const warning of warnings) print(warning);
        print(`Applied UI preset; component style: ${result.style}.`);
        for (const file of result.files) print(`Built ${file}`);
      }
    });
}
