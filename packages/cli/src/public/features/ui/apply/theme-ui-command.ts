import { Command } from '@cliffy/command';
import {
  applyBrandTheme,
  parseBrandAreaSurface,
  parseBrandErrorPalette,
  parseBrandGrayPreset,
  parseBrandGroundPreset,
  parseBrandInitialScheme,
  parseBrandRadiusPreset,
  parseBrandTintPreset,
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
  readonly primaryDark?: string;
  readonly gray?: string;
  readonly tint?: string;
  readonly ground?: string;
  readonly sidebar?: string;
  readonly topbar?: string;
  readonly scheme?: string;
  readonly errors?: string;
  readonly radius?: string;
  readonly font?: string;
  readonly reset?: boolean;
  readonly dryRun?: boolean;
  readonly projectRoot?: string;
  readonly app?: string;
  readonly json?: boolean;
}

/** Create the public `ui:theme` command, which writes the brand and surface settings of an app. */
export function createUiThemeCommand(dependencies: UiThemeCommandDependencies) {
  const print = dependencies.print ?? outputText;
  return new Command()
    .name('ui:theme')
    .description(
      'Set the brand color, surface gray, tint, ground, corner radius and font of an app, with a WCAG AA contrast check',
    )
    .option(
      '--primary <color:string>',
      'Brand color: hex, a color name, rgb(), hsl() or oklch(), opaque (e.g. #2563eb)',
    )
    .option(
      '--primary-dark <color:string>',
      'Brand color in dark mode (default: --primary, made lighter if it is hard to see there)',
    )
    .option(
      '--gray <family:string>',
      'Neutral gray family (neutral, slate, zinc, stone, sand, mauve, olive, mist, rose) or hue-0 to hue-359',
    )
    .option('--tint <level:string>', 'Gray tint strength (low, medium, or high)')
    .option(
      '--ground <preset:string>',
      'How light the page and the cards are (white, soft, tinted, paper, or deep)',
    )
    .option('--sidebar <surface:string>', 'Sidebar surface (page, light, dark, or brand)')
    .option('--topbar <surface:string>', 'Top bar surface (page, light, dark, or brand)')
    .option(
      '--scheme <mode:string>',
      'Initial color scheme for new visitors (device, light, or dark)',
    )
    .option(
      '--errors <hue:string>',
      'Error and destructive color hue (orange, crimson, or magenta)',
    )
    .option('--radius <scale:string>', 'Corner radius scale (sharp, default, or soft)')
    .option('--font <family:string>', 'Brand sans-serif font family or CSS stack')
    .option('--reset', 'Drop the settings of earlier runs and start from the theme', {
      default: false,
    })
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
      const gray = options.gray !== undefined ? parseBrandGrayPreset(options.gray) : undefined;
      const tint = options.tint !== undefined ? parseBrandTintPreset(options.tint) : undefined;
      const ground = options.ground !== undefined
        ? parseBrandGroundPreset(options.ground)
        : undefined;
      const sidebar = options.sidebar !== undefined
        ? parseBrandAreaSurface(options.sidebar, '--sidebar')
        : undefined;
      const topbar = options.topbar !== undefined
        ? parseBrandAreaSurface(options.topbar, '--topbar')
        : undefined;
      const scheme = options.scheme !== undefined
        ? parseBrandInitialScheme(options.scheme)
        : undefined;
      const errors = options.errors !== undefined
        ? parseBrandErrorPalette(options.errors)
        : undefined;
      const radius = options.radius !== undefined
        ? parseBrandRadiusPreset(options.radius)
        : undefined;
      const result = await applyBrandTheme(
        {
          root,
          primary: options.primary,
          primaryDark: options.primaryDark,
          gray,
          tint,
          ground,
          sidebar,
          topbar,
          scheme,
          errors,
          radius,
          font: options.font,
          reset: options.reset,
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
              settings: result.settings,
              changedTokens: result.brand.changedTokens,
              lightPrimary: result.brand.lightPrimary,
              lightPrimaryFg: result.brand.lightPrimaryFg,
              darkPrimary: result.brand.darkPrimary,
              darkPrimaryFg: result.brand.darkPrimaryFg,
              gray: result.brand.gray,
              tint: result.brand.tint,
              ground: result.brand.ground,
              sidebar: result.brand.sidebar,
              topbar: result.brand.topbar,
              scheme: result.settings.scheme,
              errors: result.brand.errors,
              radius: result.brand.radius,
              font: result.brand.font,
              adjustments: result.brand.adjustments,
              ...(result.errorColorHint ? { errorColorHint: result.errorColorHint } : {}),
              ...(result.schemeNote ? { schemeNote: result.schemeNote } : {}),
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
        ? Object.keys(result.settings).length > 0
          ? `${mode} ${result.brand.changedTokens.length} brand tokens in ${result.target}.`
          : `${mode} ${result.target} to the values of the theme.`
        : `No brand token changes needed in ${result.target}.`;
      print(summary);
      const primaries = [
        ...(result.brand.lightPrimary
          ? [`light ${result.brand.lightPrimary} (fg ${result.brand.lightPrimaryFg})`]
          : []),
        ...(result.brand.darkPrimary
          ? [`dark ${result.brand.darkPrimary} (fg ${result.brand.darkPrimaryFg})`]
          : []),
      ];
      if (primaries.length > 0) print(`  primary: ${primaries.join(', ')}`);
      if (result.brand.adjustments.length > 0) {
        print(
          '  other shades, because these roles would have too little contrast with this color:',
        );
        for (
          const { scheme: s, area, role, requested, applied, minimum } of result.brand.adjustments
        ) {
          const scope = area ? `${s} ${area === 'topbar' ? 'top bar' : area}` : s;
          print(`  - [${scope}] --ns-${role}: ${applied} instead of ${requested} (${minimum}:1)`);
        }
      }
      if (result.kept.length > 0) {
        print(`  kept from earlier runs: ${result.kept.join(', ')} (--reset drops them)`);
      }
      if (result.replacedUnrecorded) {
        print(
          `  replaced: the earlier brand settings in ${result.target}. They had no record in components.json. To keep them, run the command again with all settings.`,
        );
      }
      if (result.brand.gray) print(`  gray: ${result.brand.gray}`);
      if (result.brand.tint) print(`  tint: ${result.brand.tint}`);
      if (result.brand.ground) print(`  ground: ${result.brand.ground}`);
      if (result.brand.sidebar) print(`  sidebar: ${result.brand.sidebar}`);
      if (result.brand.topbar) print(`  topbar: ${result.brand.topbar}`);
      if (result.settings.scheme) print(`  scheme: ${result.settings.scheme}`);
      if (result.brand.errors) print(`  errors: ${result.brand.errors}`);
      if (result.brand.radius) print(`  radius: ${result.brand.radius}`);
      if (result.brand.font) print(`  font: ${result.brand.font}`);
      if (result.errorColorHint) print(`  note: ${result.errorColorHint}`);
      if (result.schemeNote) print(`  note: ${result.schemeNote}`);
      print(
        `  contrast: ${result.brand.contrast.passed}/${result.brand.contrast.checks} WCAG AA pairs passed (advisory best-effort static check — a pass does not guarantee rendered contrast).`,
      );
      if (result.brand.contrast.failures.length > 0) {
        print(
          `  warning: ${result.target} already had ${result.brand.contrast.failures.length} conflict(s) before this change. \`netscript tokens check\` fails until these are fixed:`,
        );
        for (const failure of result.brand.contrast.failures) {
          const scope = failure.area
            ? `${failure.scheme} ${failure.area === 'topbar' ? 'top bar' : failure.area}`
            : failure.scheme;
          print(
            failure.reason
              ? `  - [${scope}] ${failure.pair}: ${failure.reason}`
              : `  - [${scope}] ${failure.pair}: ${
                failure.ratio.toFixed(2)
              }:1 < ${failure.minimum}:1 (${failure.foreground} on ${failure.background})`,
          );
        }
        print(
          '  Set the brand color with `netscript ui:theme`. Set other colors in `tokens/semantic.tokens.json` followed by `netscript tokens build`.',
        );
      }
    });
}
