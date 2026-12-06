import { Command } from '@cliffy/command';
import {
  applyBrandTheme,
  parseBrandRadiusPreset,
} from '../../../../kernel/application/tokens/apply-brand-theme.ts';
import type { UiRegistryDependencies } from '../../../../kernel/application/ui/v2/registry-client.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../presentation/support.ts';

/** Dependencies for the public `ui:theme` brand generator command. */
export interface UiThemeCommandDependencies {
  readonly installDependencies: UiRegistryDependencies;
  readonly resolveUiAppRoot: UiAppRootResolver;
  readonly print?: (message: string) => void;
}

interface UiThemeCommandOptions {
  readonly primary?: string;
  readonly radius?: string;
  readonly font?: string;
  readonly dryRun?: boolean;
  readonly projectRoot?: string;
  readonly app?: string;
  readonly json?: boolean;
}

/** Create the public `ui:theme` brand knob generator command. */
export function createUiThemeCommand(dependencies: UiThemeCommandDependencies) {
  const print = dependencies.print ?? outputText;
  return new Command()
    .name('ui:theme')
    .description(
      'Rewrite brand knobs (primary color, radius, font) in assets/tokens.css with WCAG AA contrast checks',
    )
    .option('--primary <color:string>', 'Brand primary CSS color (e.g. #2563eb or oklch(...))')
    .option('--radius <scale:string>', 'Corner radius scale (sharp, default, or soft)')
    .option('--font <family:string>', 'Brand sans-serif font family or CSS stack')
    .option('--dry-run', 'Validate contrast and preview changes without writing files', {
      default: false,
    })
    .option('--project-root <path:string>', 'Project root directory')
    .option('--app <name:string>', 'Fresh app workspace name')
    .option('--json', 'Emit machine-readable result JSON', { default: false })
    .action(async (options: UiThemeCommandOptions): Promise<void> => {
      const root = await requireUiAppRoot(dependencies.resolveUiAppRoot, {
        projectRoot: options.projectRoot,
        app: options.app,
      });
      const radius = options.radius !== undefined
        ? parseBrandRadiusPreset(options.radius)
        : undefined;
      const result = await applyBrandTheme(
        {
          root,
          primary: options.primary,
          radius,
          font: options.font,
          dryRun: options.dryRun,
        },
        {
          fs: dependencies.installDependencies.fs,
          tokenEngine: dependencies.installDependencies.tokenEngine,
          paths: dependencies.installDependencies.paths,
        },
      );
      if (options.json) {
        print(
          JSON.stringify(
            {
              target: result.target,
              dryRun: result.dryRun,
              changed: result.changed,
              changedTokens: result.brand.changedTokens,
              lightPrimary: result.brand.lightPrimary,
              lightPrimaryFg: result.brand.lightPrimaryFg,
              darkPrimary: result.brand.darkPrimary,
              darkPrimaryFg: result.brand.darkPrimaryFg,
              radius: result.brand.radius,
              font: result.brand.font,
              contrast: {
                advisory: true,
                checks: result.brand.contrast.checks,
                passed: result.brand.contrast.passed,
                failures: result.brand.contrast.failures,
              },
            },
            null,
            2,
          ),
        );
        return;
      }
      const mode = result.dryRun ? '[dry-run] Would update' : 'Updated';
      const summary = result.changed
        ? `${mode} ${result.brand.changedTokens.length} brand tokens in ${result.target}.`
        : `No brand token changes needed in ${result.target}.`;
      print(summary);
      if (result.brand.lightPrimary && result.brand.darkPrimary) {
        print(
          `  primary: light ${result.brand.lightPrimary} (fg ${result.brand.lightPrimaryFg}), dark ${result.brand.darkPrimary} (fg ${result.brand.darkPrimaryFg})`,
        );
      }
      if (result.brand.radius) print(`  radius: ${result.brand.radius}`);
      if (result.brand.font) print(`  font: ${result.brand.font}`);
      print(
        `  contrast: ${result.brand.contrast.passed}/${result.brand.contrast.checks} WCAG AA pairs passed (advisory best-effort static check — a pass does not guarantee rendered contrast).`,
      );
      if (result.brand.contrast.failures.length > 0) {
        print(
          `  warning: ${result.brand.contrast.failures.length} pre-existing app-region conflict(s) remain in ${result.target}; \`netscript tokens check\` will fail until they are moved to \`netscript ui:theme --primary <color>\` (or a semantic override in \`tokens/semantic.tokens.json\` + \`netscript tokens build\`) or removed from ${result.target}:`,
        );
        for (const failure of result.brand.contrast.failures) {
          print(
            failure.reason
              ? `  - [${failure.scheme}] ${failure.pair}: ${failure.reason}`
              : `  - [${failure.scheme}] ${failure.pair}: ${
                failure.ratio.toFixed(2)
              }:1 < ${failure.minimum}:1 (${failure.foreground} on ${failure.background})`,
          );
        }
      }
    });
}
