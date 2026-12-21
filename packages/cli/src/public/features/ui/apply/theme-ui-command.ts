import {
  type ChartChoices,
  COMPONENT_FORMS,
  FORM_NAMES,
  type FormName,
} from '@netscript/fresh-ui/token-config';
import type { BrandThemeInput } from '@netscript/fresh-ui/tokens';
import { Command } from '@cliffy/command';
import {
  applyBrandTheme,
  settingProperty,
} from '../../../../kernel/application/tokens/apply-brand-theme.ts';
import type { UiThemeSettings } from '../../../../kernel/domain/ui/ui-config.ts';
import type { UiRegistryDependencies } from '../../../../kernel/application/ui/v2/registry-client.ts';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../presentation/support.ts';

/** Dependencies for the public `ui:theme` brand generator command. */
export interface UiThemeCommandDependencies {
  readonly installDependencies: UiRegistryDependencies;
  readonly resolveUiAppRoot: UiAppRootResolver;
  readonly print?: (message: string) => void;
}

/** The settings of `ui:theme`, with the names of a theme code. The generator checks the values. */
type SingleSetting = Exclude<keyof UiThemeSettings, keyof ChartChoices>;
const SETTING_OPTIONS: Readonly<Record<SingleSetting, readonly [string, string]>> = {
  ...Object.fromEntries(
    FORM_NAMES.map(
      (name) => [name, ['form', `Form of ${name} (${COMPONENT_FORMS[name].join(', ')})`]],
    ),
  ) as Record<FormName, [string, string]>,
  primary: ['color', 'Brand color (opaque hex, CSS name, rgb(), hsl() or oklch())'],
  'primary-dark': [
    'color',
    'Brand color in dark mode (default: --primary, made lighter if it is hard to see there)',
  ],
  gray: [
    'family',
    'Neutral gray family (neutral, slate, zinc, stone, sand, mauve, olive, mist, rose) or hue-0 to hue-359',
  ],
  tint: ['level', 'Gray tint strength (low, medium, or high)'],
  ground: [
    'preset',
    'How light the page and the cards are (white, soft, tinted, paper, or deep)',
  ],
  sidebar: ['color', 'Color of the sidebar (page, light, dark, or brand)'],
  topbar: ['color', 'Color of the top bar (page, light, dark, or brand)'],
  scheme: ['mode', 'Mode for a visitor who has not chosen one (device, light, or dark)'],
  errors: ['color', 'Color of errors and delete buttons (orange, crimson, or magenta)'],
  body: ['font', 'Font of the text, as an id of the catalog, for example figtree'],
  heading: ['font', 'Font of the headings, for example newsreader'],
  'label-font': ['font', 'Font of labels, badges and small titles'],
  'number-font': ['font', 'Font of data and numbers'],
  corners: ['scale', 'How round all parts are (sharp, small, medium, large, or round)'],
  'card-corners': ['scale', 'Corners of cards, dialogs, sheets and menus (default: --corners)'],
  'button-corners': [
    'scale',
    'Corners of buttons, navigation items, tabs and badges (default: --corners)',
  ],
  'field-corners': [
    'scale',
    'Corners of input fields, selects and text areas (default: --corners)',
  ],
  density: [
    'level',
    'Height of controls and the space around them (dense, compact, comfortable, chunky, or airy)',
  ],
  shadows: [
    'style',
    'Shadows of cards, buttons and menus (none, menus, soft, float, deep, offset, or block)',
  ],
  borders: ['width', 'Width of borders (thin: 1px, medium: 1.5px, or thick: 2px)'],
  lines: ['contrast', 'How strong the lines of cards and tables are (quiet, clear, or ink)'],
  radius: ['scale', 'Earlier name of --corners (sharp, default, or soft)'],
  font: [
    'family',
    'Another font for everything, as a family or a CSS font stack. The app loads it itself',
  ],
};

// The parser supplies a string for each flag except the repeatable chart choice.
type ThemeFlags = Partial<
  Record<Exclude<keyof BrandThemeInput, 'existingCss' | 'preset'> | 'scheme' | FormName, string>
>;

interface UiThemeCommandOptions extends ThemeFlags {
  readonly icons?: string;
  readonly chart?: string[];
  readonly reset?: boolean;
  readonly dryRun?: boolean;
  readonly projectRoot?: string;
  readonly app?: string;
  readonly json?: boolean;
}

/** Create the public `ui:theme` command, which writes the theme settings of an app. */
export function createUiThemeCommand(dependencies: UiThemeCommandDependencies) {
  const print = dependencies.print ?? outputText;
  const command = new Command()
    .name('ui:theme')
    .description(
      'Set colors, start mode, fonts, shape, density, component forms, icons and charts. Check contrast against WCAG AA',
    );
  for (const [name, [value, description]] of Object.entries(SETTING_OPTIONS)) {
    command.option(`--${name} <${value}:string>`, description);
  }
  return command
    .option('--icons <set:string>', 'Icon set (lucide, sharp, geometric or minimal)')
    .option(
      '--chart <choice:string>',
      'Chart setting or form, for example marks=ticks or time=bars. Repeat for more choices',
      { collect: true },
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
      const names = Object.keys(SETTING_OPTIONS) as SingleSetting[];
      // Cliffy omits empty string arguments. Preserve an explicitly empty scale or form so the
      // generator can reject it, including when both names for corners were passed.
      const args = command.getRawArgs();
      const settings: UiThemeSettings = Object.fromEntries(
        names.map((name) => {
          const scale = name === 'corners' || name.endsWith('-corners') || name === 'radius';
          const supplied = (scale || Object.hasOwn(COMPONENT_FORMS, name)) &&
            (args.includes(`--${name}`) || args.includes(`--${name}=`));
          return [name, options[settingProperty(name)] ?? (supplied ? '' : undefined)];
        }),
      );
      const result = await applyBrandTheme(
        {
          root,
          ...settings,
          chart: options.chart,
          icons: options.icons,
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
              cssChanged: result.cssChanged,
              formsChanged: result.formsChanged,
              presetChanged: result.presetChanges.length > 0,
              presetChanges: result.presetChanges,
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
      if (result.cssChanged) {
        print(
          result.brand.changedTokens.length > 0
            ? `${mode} ${result.brand.changedTokens.length} brand tokens in ${result.target}.`
            : `${mode} ${result.target} to the values of the theme.`,
        );
      }
      if (result.presetChanges.includes('density')) {
        print(`${mode} the density in ${result.presetTarget}.`);
      }
      if (result.presetChanges.includes('scheme')) {
        print(
          `${mode} the start mode in ${result.presetTarget} to ${
            result.settings.scheme ?? 'device'
          }.`,
        );
      }
      if (result.presetChanges.includes('fontImports')) {
        print(`${mode} font stylesheet URLs in ${result.presetTarget}.`);
      }
      if (result.presetChanges.includes('forms')) {
        print(`${mode} the component forms in ${result.presetTarget}.`);
      }
      if (result.formsChanged) print(`${mode} the component forms in styles.css.`);
      if (result.runtimeFile) print(`${mode} icon and chart settings in ${result.runtimeFile}.`);
      if (options.icons || options.chart || result.runtimeFile) print(`  icons: ${result.icons}`);
      if (!result.changed) print('No theme changes needed.');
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
      for (const [name, value] of Object.entries(result.settings)) {
        if (!name.startsWith('primary')) print(`  ${name}: ${value}`);
      }
      print(
        `  contrast: ${result.brand.contrast.passed}/${result.brand.contrast.checks} WCAG AA pairs passed in the static check. Check the rendered contrast in the browser.`,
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
