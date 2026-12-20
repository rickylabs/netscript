import { Command } from '@cliffy/command';
import {
  applyBrandTheme,
  parseBrandFontPreset,
  parseBrandGrayPreset,
  parseBrandGroundPreset,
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
  readonly body?: string;
  readonly heading?: string;
  readonly labelFont?: string;
  readonly numberFont?: string;
  readonly icons?: string;
  readonly chart?: string[];
  readonly radius?: string;
  readonly font?: string;
  readonly reset?: boolean;
  readonly dryRun?: boolean;
  readonly projectRoot?: string;
  readonly app?: string;
  readonly json?: boolean;
}

/** Create the public `ui:theme` command, which writes the theme settings of an app. */
export function createUiThemeCommand(dependencies: UiThemeCommandDependencies) {
  const print = dependencies.print ?? outputText;
  return new Command()
    .name('ui:theme')
    .description(
      'Set colors, fonts, corners, icons and charts, and check WCAG AA contrast',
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
    .option(
      '--body <font:string>',
      'Font of the text, as an id of the catalog, for example figtree',
    )
    .option('--heading <font:string>', 'Font of the headings, for example newsreader')
    .option('--label-font <font:string>', 'Font of labels, badges and small titles')
    .option('--number-font <font:string>', 'Font of data and numbers')
    .option('--icons <set:string>', 'Icon set (lucide, sharp, geometric or minimal)')
    .option(
      '--chart <choice:string>',
      'Chart setting or form, for example marks=ticks or time=bars. Repeat for more choices',
      { collect: true },
    )
    .option('--radius <scale:string>', 'Corner radius scale (sharp, default, or soft)')
    .option(
      '--font <family:string>',
      'Another font for everything, as a family or a CSS font stack. The app loads it itself',
    )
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
      const body = options.body !== undefined
        ? parseBrandFontPreset(options.body, '--body')
        : undefined;
      const heading = options.heading !== undefined
        ? parseBrandFontPreset(options.heading, '--heading')
        : undefined;
      const labelFont = options.labelFont !== undefined
        ? parseBrandFontPreset(options.labelFont, '--label-font')
        : undefined;
      const numberFont = options.numberFont !== undefined
        ? parseBrandFontPreset(options.numberFont, '--number-font')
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
          body,
          heading,
          labelFont,
          numberFont,
          icons: options.icons,
          chart: options.chart,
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
              runtimeFile: result.runtimeFile,
              icons: result.icons,
              brandChanged: result.brandChanged,
              dryRun: result.dryRun,
              changed: result.changed,
              settings: result.settings,
              warnings: result.warnings,
              changedTokens: result.brand.changedTokens,
              lightPrimary: result.brand.lightPrimary,
              lightPrimaryFg: result.brand.lightPrimaryFg,
              darkPrimary: result.brand.darkPrimary,
              darkPrimaryFg: result.brand.darkPrimaryFg,
              gray: result.brand.gray,
              tint: result.brand.tint,
              ground: result.brand.ground,
              body: result.brand.body,
              heading: result.brand.heading,
              labelFont: result.brand.labelFont,
              numberFont: result.brand.numberFont,
              fontImports: result.brand.fontImports,
              radius: result.brand.radius,
              font: result.brand.font,
              adjustments: result.brand.adjustments,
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
      for (const warning of result.warnings) print(warning);
      const mode = result.dryRun ? '[dry-run] Would update' : 'Updated';
      const summary = result.brandChanged
        ? Object.keys(result.settings).length > 0
          ? `${mode} ${result.brand.changedTokens.length} brand tokens in ${result.target}.`
          : `${mode} ${result.target} to the values of the theme.`
        : `No brand token changes needed in ${result.target}.`;
      print(summary);
      if (result.runtimeFile) print(`${mode} icon and chart settings in ${result.runtimeFile}.`);
      if (options.icons || options.chart || result.runtimeFile) {
        print(`  icons: ${result.icons}`);
        for (const [key, value] of Object.entries(result.settings)) {
          if (key.startsWith('chart-')) print(`  ${key}: ${value}`);
        }
      }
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
        for (const { scheme, role, requested, applied, minimum } of result.brand.adjustments) {
          print(`  - [${scheme}] --ns-${role}: ${applied} instead of ${requested} (${minimum}:1)`);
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
      if (result.brand.body) print(`  body: ${result.brand.body}`);
      if (result.brand.heading) print(`  heading: ${result.brand.heading}`);
      if (result.brand.labelFont) print(`  label-font: ${result.brand.labelFont}`);
      if (result.brand.numberFont) print(`  number-font: ${result.brand.numberFont}`);
      if (result.brand.radius) print(`  radius: ${result.brand.radius}`);
      if (result.brand.font) print(`  font: ${result.brand.font}`);
      print(
        `  contrast: ${result.brand.contrast.passed}/${result.brand.contrast.checks} WCAG AA pairs passed in the static check. Check the rendered contrast in the browser.`,
      );
      if (result.brand.contrast.failures.length > 0) {
        print(
          `  warning: ${result.target} already had ${result.brand.contrast.failures.length} conflict(s) before this change. \`netscript tokens check\` fails until these are fixed:`,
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
        print(
          '  Set the brand color with `netscript ui:theme`. Set other colors in `tokens/semantic.tokens.json` followed by `netscript tokens build`.',
        );
      }
    });
}
