import {
  buildTheme,
  formatThemeCode,
  listThemeDocuments,
  readThemeJson,
  THEME_BUILDER_URL,
  THEME_JSON_LIMIT,
  themeDocumentSchema,
  themePreviewFragment,
  writeThemeJson,
} from '@netscript/fresh-ui/theme';
import { Command } from '@cliffy/command';
import { readAppThemeCode } from '../../../../../kernel/application/ui/v2/presets/read-preset.ts';
import {
  isThemeFile,
  readThemeFile,
} from '../../../../../kernel/application/ui/v2/presets/resolve-preset.ts';
import type { UiRegistryDependencies } from '../../../../../kernel/application/ui/v2/registry-client.ts';
import {
  decodeUiPreset,
  type UiPreset,
  UiPresetSchema,
  uiPresetUrl,
} from '../../../../../kernel/domain/ui/ui-preset.ts';
import {
  outputText,
  outputWarning,
} from '../../../../../kernel/presentation/output/default-output.ts';
import { requireUiAppRoot, type UiAppRootResolver } from '../../../../presentation/support.ts';

/** Dependencies for the `ui:preset` commands. Only `read` looks at an app. */
export interface UiPresetCommandDependencies {
  readonly installDependencies: UiRegistryDependencies;
  readonly resolveUiAppRoot: UiAppRootResolver;
  readonly print?: (message: string) => void;
  readonly warn?: (message: string) => void;
}

interface UrlOptions {
  readonly theme?: string;
  readonly style?: string;
  readonly font?: string;
  readonly iconLibrary?: string;
}

/** A link holds a theme code. Registry references need the earlier form. */
function linkedPreset(base: UiPreset, options: UrlOptions): UiPreset {
  const { theme, style, font, iconLibrary } = options;
  if (base.version === 2 && !style && !font) {
    return {
      ...base,
      ...(theme ? { theme } : {}),
      settings: { ...base.settings, ...(iconLibrary ? { icons: iconLibrary } : {}) },
    };
  }
  if (base.version === 2 && Object.keys(base.settings).length > 0) {
    throw new Error('A theme code cannot hold --style or --font. Use a theme id with them.');
  }
  return UiPresetSchema.parse({
    ...(base.version === 2 ? { version: 1, theme: base.theme } : base),
    ...(theme ? { theme } : {}),
    ...(style ? { style } : {}),
    ...(font ? { font } : {}),
    ...(iconLibrary ? { iconLibrary } : {}),
  });
}

/** Create the commands that read, decode and share theme codes. */
export function createUiPresetCommand(dependencies: UiPresetCommandDependencies) {
  const print = dependencies.print ?? outputText;
  const warn = dependencies.warn ?? outputWarning;
  const list = new Command()
    .description('Print every built-in theme as editable JSON')
    .option('--schema', 'Print the JSON Schema for a theme document instead')
    .action(({ schema }) =>
      print(JSON.stringify(schema ? themeDocumentSchema() : listThemeDocuments(), null, 2))
    );
  const build = new Command()
    .description('Print theme JSON from a theme ID, ns2 code, preview link or local JSON file')
    .arguments('<source:string>')
    .option('--settings <json:string>', 'Override settings with a JSON object')
    .option('--preview', 'Print a link to open the JSON in the theme builder', {
      conflicts: ['code'],
    })
    .option('--code', 'Print the theme code for --preset', { conflicts: ['preview'] })
    .action(async (options, source: string) => {
      const base = isThemeFile(source)
        ? await readThemeFile(source, dependencies.installDependencies.fs)
        : /^https?:/i.test(source)
        ? decodeUiPreset(source)
        : source.trimStart().startsWith('{')
        ? readThemeJson(source)
        : source;
      let overrides: unknown = {};
      if (options.settings !== undefined) {
        if (options.settings.length > THEME_JSON_LIMIT) {
          throw new Error(`Use at most ${THEME_JSON_LIMIT} characters for --settings.`);
        }
        try {
          overrides = JSON.parse(options.settings);
        } catch {
          throw new Error('Use a JSON object for --settings.');
        }
      }
      const doc = buildTheme(base, overrides);
      print(
        options.preview
          ? THEME_BUILDER_URL + themePreviewFragment(doc)
          : options.code
          ? formatThemeCode(doc)
          : writeThemeJson(doc).trimEnd(),
      );
    });
  const read = new Command()
    .description('Print the theme code of an app, which gives another app the same look')
    .option('--project-root <path:string>', 'Project root directory')
    .option('--app <name:string>', 'Fresh app workspace name')
    .option('--json', 'Emit the code and the parts that it cannot hold as JSON')
    .action(async (options) => {
      const root = await requireUiAppRoot(dependencies.resolveUiAppRoot, options);
      const result = await readAppThemeCode(root, dependencies.installDependencies.fs);
      if (options.json) return print(JSON.stringify(result, null, 2));
      print(result.code);
      for (const note of result.notes) warn(note);
    });
  const decode = new Command().description('Print the choices of a code, link or theme id as JSON')
    .arguments('<code:string>').action((_options, code: string) => {
      print(JSON.stringify(decodeUiPreset(code), null, 2));
    });
  const url = new Command().description('Print a link to the theme builder with these choices')
    .arguments('[code:string]')
    .option('--theme <id:string>', 'Token preset id').option(
      '--style <reference:string>',
      'Style registry item',
    )
    .option('--font <reference:string>', 'Font registry item').option(
      '--icon-library <name:string>',
      'Icon library',
    )
    .action((options, code?: string) => {
      const base: UiPreset = code
        ? decodeUiPreset(code)
        : { version: 2, theme: 'studio-utility', settings: {} };
      print(uiPresetUrl(linkedPreset(base, options)));
    });
  return new Command().name('ui:preset').description('Build, read, decode and share themes')
    .command('read', read).command('decode', decode).command('url', url).command('list', list)
    .command('build', build);
}
