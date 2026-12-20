/**
 * The editable JSON form of a theme code. A document refers to a shipped theme and
 * records only the values that override it.
 * @module
 */
import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import {
  formatThemeCode,
  parseThemeCode,
  THEME_CODE_MAX_LENGTH,
  THEME_CODE_PREFIX,
  THEME_SETTINGS,
  type ThemeChoice,
  ThemeCodeError,
} from './theme-code.ts';

/** A complete, portable builder selection. Absent settings inherit from the theme. */
export interface ThemeDocument extends ThemeChoice {
  /** Version of the theme code protocol. */
  readonly version: 2;
}

/** Maximum size of a theme file or pasted JSON text in characters. */
export const THEME_JSON_LIMIT = 16_384;

/** Public site that understands both preset links and theme fragments. */
export const THEME_BUILDER_URL = 'https://rickylabs.github.io/netscript/create/';

/** Load all starting documents in the same order as the theme picker. */
export function listThemeDocuments(): readonly ThemeDocument[] {
  return TOKEN_PRESETS.map(({ id }) => ({ version: 2, theme: id, settings: {} }));
}

/** JSON Schema for editors and agent tool metadata, derived from the theme code rules. */
export function themeDocumentSchema(): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    required: ['version', 'theme', 'settings'],
    additionalProperties: false,
    properties: {
      version: { type: 'integer', enum: [2] },
      theme: { type: 'string', enum: TOKEN_PRESETS.map(({ id }) => id) },
      settings: themeSettingsSchema(),
    },
  };
}

/** The allowed overrides for a theme, including the available font and icon IDs. */
export function themeSettingsSchema(): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(THEME_SETTINGS.map(({ name, values, pattern }) => [
      name,
      {
        type: 'string',
        ...(!values
          ? { pattern: '^#?[a-fA-F0-9]{6}$' }
          : pattern
          ? { anyOf: [{ enum: values }, { pattern: pattern.source }] }
          : { enum: values }),
      },
    ])),
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function settings(value: unknown): Record<string, string> {
  if (!record(value)) throw new ThemeCodeError('Theme settings must be a JSON object.');
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    const rule = THEME_SETTINGS.find(({ name }) => name === key);
    if (!rule) throw new ThemeCodeError('Unknown theme setting "' + key + '".');
    if (
      typeof item !== 'string' || item.length > THEME_CODE_MAX_LENGTH ||
      (rule.values && item !== item.toLowerCase())
    ) {
      throw new ThemeCodeError('Use a string with a valid value for "' + key + '".');
    }
    result[key] = item;
  }
  return result;
}

function canonical(theme: string, values: unknown): ThemeDocument {
  const code = formatThemeCode({ theme, settings: settings(values) });
  return { version: 2, ...parseThemeCode(code) };
}

/** Validate untrusted JSON and normalize colors, setting order and inherited values. */
export function parseThemeDocument(value: unknown): ThemeDocument {
  if (!record(value) || !Object.hasOwn(value, 'version') || value.version !== 2) {
    throw new ThemeCodeError('A theme document needs version 2.');
  }
  if (
    !Object.hasOwn(value, 'theme') || typeof value.theme !== 'string' ||
    !Object.hasOwn(value, 'settings') || Object.keys(value).length !== 3
  ) {
    throw new ThemeCodeError('A theme document holds exactly version, theme and settings.');
  }
  return canonical(value.theme, value.settings);
}

/** Parse and validate the contents of a local JSON file. */
export function readThemeJson(text: string): ThemeDocument {
  if (text.length > THEME_JSON_LIMIT) {
    throw new ThemeCodeError(
      'Theme JSON is too long. Use at most ' + THEME_JSON_LIMIT + ' characters.',
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ThemeCodeError('Invalid theme JSON. Check the quotes, braces and commas.');
  }
  return parseThemeDocument(value);
}

/** Start with a theme ID, an ns2 code or a document. Validate the base before applying edits. */
export function buildTheme(base: unknown, overrides: unknown = {}): ThemeDocument {
  const choice = typeof base !== 'string'
    ? parseThemeDocument(base)
    : base.startsWith(THEME_CODE_PREFIX)
    ? parseThemeCode(base)
    : { theme: base, settings: {} };
  return canonical(choice.theme, { ...choice.settings, ...settings(overrides) });
}

/** Serialize a theme for a file. The same choices always give the same bytes. */
export function writeThemeJson(document: ThemeDocument): string {
  return JSON.stringify(parseThemeDocument(document), null, 2) + '\n';
}

/** Keep the document in the fragment, which the browser omits from HTTP requests. */
export function themePreviewFragment(document: ThemeDocument): string {
  return '#theme=' + encodeURIComponent(JSON.stringify(parseThemeDocument(document)));
}

/** Decode a builder fragment. Reject malformed escapes without requesting a remote file. */
export function readThemeFragment(fragment: string): ThemeDocument {
  if (!fragment.startsWith('#theme=') || fragment.length > THEME_JSON_LIMIT * 3 + 7) {
    throw new ThemeCodeError('Invalid theme preview link.');
  }
  let text: string;
  try {
    text = decodeURIComponent(fragment.slice(7));
  } catch {
    throw new ThemeCodeError('Invalid theme preview link.');
  }
  return readThemeJson(text);
}
