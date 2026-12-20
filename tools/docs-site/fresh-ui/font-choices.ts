/**
 * Font settings of the theme builder, and the pairs that it offers. The fonts themselves are in the
 * catalog of the theme code; this module holds only their ids, so the page loads no catalog.
 *
 * @module
 */
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';

/** Settings that choose a font. */
export const FONT_SETTINGS = ['body', 'heading', 'label-font', 'number-font'] as const;
/** The name of a font setting. */
export type FontSettingName = typeof FONT_SETTINGS[number];
/** Fonts by setting. A setting without a font keeps the one of the theme. */
export type FontSettings = Pick<ThemeSettings, FontSettingName>;

/** Fonts that work well together. One choice sets all font settings. */
export const FONT_PAIRS: readonly FontSettings[] = [
  { heading: 'inter', body: 'inter' },
  { heading: 'geist', body: 'geist', 'label-font': 'geist-mono', 'number-font': 'geist-mono' },
  { heading: 'newsreader', body: 'hanken-grotesk' },
  { heading: 'instrument-serif', body: 'instrument-sans' },
  { heading: 'playfair-display', body: 'dm-sans' },
  { heading: 'lora', body: 'source-sans-3' },
  { heading: 'manrope', body: 'figtree' },
  { heading: 'bricolage-grotesque', body: 'instrument-sans', 'number-font': 'space-mono' },
  { heading: 'fredoka', body: 'nunito' },
  { heading: 'roboto-slab', body: 'roboto' },
  { heading: 'space-grotesk', body: 'space-grotesk', 'label-font': 'space-mono' },
  {
    heading: 'ibm-plex-sans-condensed',
    body: 'ibm-plex-sans',
    'number-font': 'ibm-plex-mono',
  },
];

/** True when both have the same font, or none, in every setting. */
export const sameFonts = (a: FontSettings, b: FontSettings): boolean =>
  FONT_SETTINGS.every((name) => a[name] === b[name]);

/**
 * The font that shows in one place: its own one, else the chosen text font where the theme has one
 * font for both, else the font of the theme.
 */
export function fontInUse(
  name: FontSettingName,
  settings: FontSettings,
  ofTheme: (name: FontSettingName) => string,
): string {
  const own = settings[name];
  if (own) return own;
  const font = ofTheme(name);
  return settings.body && font === ofTheme('body') ? settings.body : font;
}
