import { Command } from '@cliffy/command';
import {
  applyBrandTheme,
  parseBrandBorderPreset,
  parseBrandCornerPreset,
  parseBrandDensityPreset,
  parseBrandFontPreset,
  parseBrandGrayPreset,
  parseBrandGroundPreset,
  parseBrandLinePreset,
  parseBrandRadiusPreset,
  parseBrandShadowPreset,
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
  readonly corners?: string;
  readonly cardCorners?: string;
  readonly buttonCorners?: string;
  readonly fieldCorners?: string;
  readonly density?: string;
  readonly shadows?: string;
  readonly borders?: string;
  readonly lines?: string;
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
      'Set the colors, grays, fonts, corners, density, shadows, borders and lines of an app, with a WCAG AA contrast check',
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
      'Font for text, by its id in the catalog, for example figtree',
    )
    .option('--heading <font:string>', 'Font for headings, for example newsreader')
    .option('--label-font <font:string>', 'Font for buttons, labels and badges')
    .option('--number-font <font:string>', 'Font for numbers in tables and charts')
    .option(
      '--corners <scale:string>',
      'Corner radius scale for every role (sharp, small, medium, large, or round)',
    )
    .option(
      '--card-corners <scale:string>',
      'Corner radius scale for cards, dialogs, sheets and menus (wins over --corners)',
    )
    .option(
      '--button-corners <scale:string>',
      'Corner radius scale for buttons, navigation items, tabs and badges (wins over --corners)',
    )
    .option(
      '--field-corners <scale:string>',
      'Corner radius scale for inputs, selects and text areas (wins over --corners)',
    )
    .option(
      '--density <level:string>',
      'Heights, paddings and gaps (dense, compact, comfortable, chunky, or airy)',
    )
    .option(
      '--shadows <style:string>',
      'Shadows of cards, controls, menus and top bars (none, menus, soft, float, deep, offset, or block)',
    )
    .option('--borders <width:string>', 'Border width (thin: 1px, medium: 1.5px, or thick: 2px)')
    .option(
      '--lines <contrast:string>',
      'Contrast of card borders and rules (quiet, clear, or ink)',
    )
    .option('--radius <scale:string>', 'Alias of --corners (sharp, default, or soft)')
    .option(
      '--font <family:string>',
      'Font for text that is not in the catalog, as a family or a CSS font stack',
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
      const corners = options.corners !== undefined
        ? parseBrandCornerPreset(options.corners, '--corners')
        : undefined;
      const cardCorners = options.cardCorners !== undefined
        ? parseBrandCornerPreset(options.cardCorners, '--card-corners')
        : undefined;
      const buttonCorners = options.buttonCorners !== undefined
        ? parseBrandCornerPreset(options.buttonCorners, '--button-corners')
        : undefined;
      const fieldCorners = options.fieldCorners !== undefined
        ? parseBrandCornerPreset(options.fieldCorners, '--field-corners')
        : undefined;
      const density = options.density !== undefined
        ? parseBrandDensityPreset(options.density)
        : undefined;
      const shadows = options.shadows !== undefined
        ? parseBrandShadowPreset(options.shadows)
        : undefined;
      const borders = options.borders !== undefined
        ? parseBrandBorderPreset(options.borders)
        : undefined;
      const lines = options.lines !== undefined ? parseBrandLinePreset(options.lines) : undefined;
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
          corners,
          cardCorners,
          buttonCorners,
          fieldCorners,
          density,
          shadows,
          borders,
          lines,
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
              corners: result.brand.corners,
              cardCorners: result.brand.cardCorners,
              buttonCorners: result.brand.buttonCorners,
              fieldCorners: result.brand.fieldCorners,
              density: result.brand.density,
              shadows: result.brand.shadows,
              borders: result.brand.borders,
              lines: result.brand.lines,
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
      if (result.brand.corners) print(`  corners: ${result.brand.corners}`);
      if (result.brand.cardCorners) print(`  card-corners: ${result.brand.cardCorners}`);
      if (result.brand.buttonCorners) print(`  button-corners: ${result.brand.buttonCorners}`);
      if (result.brand.fieldCorners) print(`  field-corners: ${result.brand.fieldCorners}`);
      if (result.brand.density) print(`  density: ${result.brand.density}`);
      if (result.brand.shadows) print(`  shadows: ${result.brand.shadows}`);
      if (result.brand.borders) print(`  borders: ${result.brand.borders}`);
      if (result.brand.lines) print(`  lines: ${result.brand.lines}`);
      if (result.brand.radius) print(`  radius: ${result.brand.radius}`);
      if (result.brand.font) print(`  font: ${result.brand.font}`);
      print(
        `  contrast: ${result.brand.contrast.passed}/${result.brand.contrast.checks} WCAG AA pairs passed (advisory best-effort static check — a pass does not guarantee rendered contrast).`,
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
