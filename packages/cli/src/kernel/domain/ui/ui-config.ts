import {
  BRAND_RADIUS_PRESETS,
  isThemeGray,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_FONT_IDS,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
} from '@netscript/fresh-ui/token-config';
import { z } from 'zod';

/** App-owned registry settings, separate from the DTCG token configuration. */
export const UI_CONFIG_FILE = 'components.json';
/** Install provenance and byte baselines for copied registry items. */
export const UI_LOCK_FILE = 'fresh-ui.lock.json';
/** Default component sources, shared by all token-only Utility presets. */
export const UI_DEFAULT_STYLE = 'style-utility';
/** Theme installed for a new application; existing token configuration remains authoritative. */
export const UI_DEFAULT_THEME = 'theme-studio-utility';
/** Icon set of every theme. */
export const UI_DEFAULT_ICON_LIBRARY = 'lucide';
/** Path aliases resolve to local directories inside the selected Fresh application. */
export const UI_DEFAULT_ALIASES = {
  components: 'components',
  ui: 'components/ui',
  lib: 'lib',
  hooks: 'hooks',
  assets: 'assets',
  islands: 'islands/ui',
} as const;

/** Accept only portable, relative paths without traversal or control characters. */
export function isUiRelativePath(path: string): boolean {
  return path.length > 0 && !/[\\:]/.test(path) &&
    [...path].every((part) => part.charCodeAt(0) >= 32) && !path.startsWith('/') &&
    path.split('/').every((part) => part !== '..' && part !== '' && part.toLowerCase() !== '.git');
}

const localPath = z.string().refine(isUiRelativePath, 'Registry paths must remain inside the app');
const HTTP_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const registryUrl = z.string().min(1).superRefine((value, context) => {
  try {
    uiRegistryUrl(value.replaceAll('{name}', '__item__'));
  } catch (error) {
    context.addIssue({
      code: 'custom',
      // URL parser errors may contain the raw input; policy errors already redact credentials.
      message: error instanceof Error && !(error instanceof TypeError)
        ? error.message
        : 'Invalid registry URL',
    });
  }
});
/** A static item URL template or a source registry catalog, with unresolved header templates. */
export const UiRegistrySourceSchema = z.union([
  registryUrl,
  z.object({
    url: registryUrl,
    index: registryUrl.optional(),
    headers: z.record(z.string(), z.string()).default({}),
  }).strict(),
]);
const catalogFontId = z.string().refine(
  (value) => THEME_FONT_IDS.includes(value),
  `Expected one of ${THEME_FONT_IDS.join(', ')}`,
);

/** Settings of an app that differ from its theme, as `ui:theme` and theme codes set them. */
export const UiThemeSettingsSchema = z.object({
  primary: z.string().min(1).optional(),
  'primary-dark': z.string().min(1).optional(),
  gray: z.string().refine(
    isThemeGray,
    `Expected one of ${THEME_GRAY_NAMES.join(', ')}, or hue-0 to hue-359`,
  ).optional(),
  tint: z.enum(THEME_TINT_LEVELS).optional(),
  ground: z.enum(THEME_GROUND_PRESETS).optional(),
  body: catalogFontId.optional(),
  heading: catalogFontId.optional(),
  'label-font': catalogFontId.optional(),
  'number-font': catalogFontId.optional(),
  corners: z.enum(THEME_CORNER_PRESETS).optional(),
  'card-corners': z.enum(THEME_CORNER_PRESETS).optional(),
  'button-corners': z.enum(THEME_CORNER_PRESETS).optional(),
  'field-corners': z.enum(THEME_CORNER_PRESETS).optional(),
  density: z.enum(THEME_DENSITY_PRESETS).optional(),
  shadows: z.enum(THEME_SHADOW_PRESETS).optional(),
  borders: z.enum(THEME_BORDER_PRESETS).optional(),
  lines: z.enum(THEME_LINE_PRESETS).optional(),
  radius: z.enum(BRAND_RADIUS_PRESETS).optional(),
  font: z.string().min(1).optional(),
}).strict();
/** Settings of an app that differ from its theme. Colors are hex codes. */
export type UiThemeSettings = z.infer<typeof UiThemeSettingsSchema>;
/** Validate config before resolving any network requests or install destinations. */
export const UiConfigSchema = z.object({
  version: z.literal(1).default(1),
  style: z.string().min(1).default(UI_DEFAULT_STYLE),
  iconLibrary: z.string().min(1).default(UI_DEFAULT_ICON_LIBRARY),
  settings: UiThemeSettingsSchema.optional(),
  aliases: z.object({
    components: localPath.default(UI_DEFAULT_ALIASES.components),
    ui: localPath.default(UI_DEFAULT_ALIASES.ui),
    lib: localPath.default(UI_DEFAULT_ALIASES.lib),
    hooks: localPath.default(UI_DEFAULT_ALIASES.hooks),
    assets: localPath.default(UI_DEFAULT_ALIASES.assets),
    islands: localPath.default(UI_DEFAULT_ALIASES.islands),
  }).strict().default(UI_DEFAULT_ALIASES),
  registries: z.record(z.string().regex(/^@[a-zA-Z0-9][a-zA-Z0-9_.-]*$/), UiRegistrySourceSchema)
    .default({}),
}).strict();

/** Validated local application registry settings. */
export type UiConfig = z.infer<typeof UiConfigSchema>;
/** One configured namespace source, preserving environment placeholders. */
export type UiRegistrySource = z.infer<typeof UiRegistrySourceSchema>;

/** Normalize public GitHub sources and require HTTPS, except HTTP on exact loopback hosts. */
export function uiRegistryUrl(input: string): string {
  let value = input;
  if (value.startsWith('github:')) {
    const repository = value.slice('github:'.length);
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
      throw new Error('Invalid public GitHub registry reference');
    }
    value = `https://raw.githubusercontent.com/${repository}/HEAD/registry.json`;
  }
  const url = new URL(value);
  if (url.username || url.password) {
    throw new Error('Registry credentials belong in environment-backed headers, not URLs');
  }
  if (url.search) {
    throw new Error('Registry URLs must not contain a query string');
  }
  if (url.hash) {
    throw new Error('Registry URLs must not contain a fragment');
  }
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && HTTP_LOOPBACK_HOSTS.has(url.hostname))
  ) {
    throw new Error(`Registry URLs require HTTPS (HTTP is allowed only for loopback): ${input}`);
  }
  if (url.hostname === 'github.com') {
    const [owner, repo, marker, ref, ...path] = url.pathname.split('/').filter(Boolean);
    if (!owner || !repo || (marker && marker !== 'tree' && marker !== 'blob')) {
      throw new Error('Invalid public GitHub registry URL');
    }
    const source = path.length
      ? path.join('/') + (marker === 'tree' ? '/registry.json' : '')
      : 'registry.json';
    return `https://raw.githubusercontent.com/${owner}/${repo}/${ref ?? 'HEAD'}/${source}`;
  }
  return url.href;
}

/** Keep malformed metadata from reflecting authentication values in error diagnostics. */
export function parseUiRegistryJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    throw new Error('Registry metadata is not valid JSON');
  }
}
