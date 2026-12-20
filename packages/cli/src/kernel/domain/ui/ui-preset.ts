import {
  formatThemeCode,
  parseThemeCode,
  readThemeFragment,
  THEME_BUILDER_URL,
  THEME_CODE_PREFIX,
  THEME_JSON_LIMIT,
  ThemeCodeError,
  type ThemeDocument,
} from '@netscript/fresh-ui/theme';
import { z } from 'zod';

/** References to a theme and registry items: a theme id, a preset JSON file or an `ns1_` code. */
export interface UiReferencePreset {
  version: 1;
  theme?: string;
  style?: string;
  font?: string;
  iconLibrary?: string;
}

/** A complete look from an `ns2_` theme code: a theme and all settings that differ from it. */
export type UiThemePreset = ThemeDocument;

/** Setup-time choices that ui:preset prints and ui:init, ui:apply and init read. */
export type UiPreset = UiReferencePreset | UiThemePreset;

/** Versioned preset identifiers remain independent of token source and semantic overrides. */
export const UiPresetSchema: z.ZodType<UiReferencePreset> = z.object({
  version: z.literal(1),
  theme: z.string().min(1).optional(),
  style: z.string().min(1).optional(),
  font: z.string().min(1).optional(),
  iconLibrary: z.string().min(1).optional(),
}).strict();
/** Prefix of the earlier, encoded codes. It distinguishes them from plain token preset ids. */
export const UI_PRESET_PREFIX = 'ns1_';
/** Public builder URL; this helper constructs a link without fetching a site or executing code. */
export const UI_PRESET_BASE_URL: string = THEME_BUILDER_URL;
/** Bound untrusted codes, plain ids and shared URLs before URL/base64/JSON parsing. */
export const UI_PRESET_MAX_INPUT_LENGTH = 4_096;

/** Input exceeds the setup-time preset protocol's allocation budget. */
export class UiPresetTooLargeError extends Error {
  constructor() {
    super(`A theme code or a link has at most ${UI_PRESET_MAX_INPUT_LENGTH} characters.`);
    this.name = 'UiPresetTooLargeError';
  }
}

/** Input cannot be parsed as a declared preset code, URL or identifier. */
export class UiPresetMalformedError extends Error {
  constructor() {
    super(
      'This is not a theme code, a shared link or a theme id. A theme code looks like ns2_studio-cloud.primary-0f7a5a.',
    );
    this.name = 'UiPresetMalformedError';
  }
}

/** A versioned envelope or payload requires a decoder this release does not implement. */
export class UnsupportedUiPresetVersionError extends Error {
  constructor() {
    super('This code needs a newer version of NetScript.');
    this.name = 'UnsupportedUiPresetVersionError';
  }
}

/** Decode a theme code, an earlier code, a shared URL, or a simple token preset id. */
export function decodeUiPreset(input: string): UiPreset {
  // Bound the link itself as before. A JSON fragment has its own limit, including percent escapes.
  const hash = input.indexOf('#');
  const preview = /^https?:/i.test(input) && hash >= 0 && input.startsWith('#theme=', hash);
  if (
    preview
      ? hash > UI_PRESET_MAX_INPUT_LENGTH || input.length - hash > THEME_JSON_LIMIT * 3 + 7
      : input.length > UI_PRESET_MAX_INPUT_LENGTH
  ) throw new UiPresetTooLargeError();
  try {
    let code = input;
    if (/^https?:/i.test(code)) {
      const link = new URL(code);
      if (link.username || link.password) throw new UiPresetMalformedError();
      if (link.hash.startsWith('#theme=')) return readThemeFragment(link.hash);
      code = link.searchParams.get('preset') ?? '';
    }
    if (code.startsWith(THEME_CODE_PREFIX)) return { version: 2, ...parseThemeCode(code) };
    if (!code.startsWith(UI_PRESET_PREFIX)) {
      if (/^ns\d+_/.test(code)) throw new UnsupportedUiPresetVersionError();
      if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(code)) throw new UiPresetMalformedError();
      return { version: 1, theme: code };
    }
    const bytes = Uint8Array.fromBase64(code.slice(UI_PRESET_PREFIX.length), {
      alphabet: 'base64url',
    });
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (typeof value === 'object' && value !== null && 'version' in value && value.version !== 1) {
      throw new UnsupportedUiPresetVersionError();
    }
    return UiPresetSchema.parse(value);
  } catch (error) {
    if (error instanceof UnsupportedUiPresetVersionError || error instanceof ThemeCodeError) {
      throw error;
    }
    throw new UiPresetMalformedError();
  }
}

/** Write a theme code, or the earlier code for a preset that names registry items. */
export function encodeUiPreset(preset: UiPreset): string {
  if (preset.version === 2) return formatThemeCode(preset);
  const code = UI_PRESET_PREFIX +
    new TextEncoder().encode(JSON.stringify(UiPresetSchema.parse(preset)))
      .toBase64({ alphabet: 'base64url', omitPadding: true });
  if (code.length > UI_PRESET_MAX_INPUT_LENGTH) throw new UiPresetTooLargeError();
  return code;
}

/** Construct a shareable preset URL without adding private application metadata. */
export function uiPresetUrl(preset: UiPreset): string {
  const url = new URL(UI_PRESET_BASE_URL);
  url.searchParams.set('preset', encodeUiPreset(preset));
  if (url.href.length > UI_PRESET_MAX_INPUT_LENGTH) throw new UiPresetTooLargeError();
  return url.href;
}
