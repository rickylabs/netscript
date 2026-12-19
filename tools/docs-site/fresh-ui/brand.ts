/**
 * A reader's own color in the theme builder, from the function behind `netscript ui:theme`.
 *
 * The builder and the preview import this module when the color field is first used. It carries
 * Color.js and the contrast checker, so it must stay out of the initial requests.
 *
 * @module
 */
import { generateBrandTheme } from '../../../packages/fresh-ui/src/tokens/theme/brand-theme.ts';
import { BRAND_THEME_START_MARKER } from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';

/** The reader's colors. An empty string stands for the color of the theme. */
export interface BrandColors {
  readonly primary: string;
  /** An own color for dark mode. Without it, dark mode uses `primary`. */
  readonly primaryDark: string;
}

/** One part that uses a close shade, because the color itself has too little contrast there. */
export interface BrandShade {
  readonly label: string;
  readonly color: string;
}

/** The outcome of the colors on one theme. Text that is not a color leaves the theme unchanged. */
export interface BrandOutcome {
  /** The override block that `ui:theme` appends to `assets/tokens.css`, or an empty string. */
  readonly css: string;
  /** What the builder reports next to the field. */
  readonly message: string;
  /** The parts with a corrected shade, for the list below the message. */
  readonly shades: readonly BrandShade[];
  /** The color that dark mode uses, in hex. */
  readonly dark?: string;
}

/** Characters of a CSS color. A shared link therefore cannot add shell syntax to the command. */
const CSS_COLOR = /^[#\w.,%()/+ -]{1,64}$/;

/** Names of the corrected roles for a reader who does not know the tokens. */
const ROLE_LABELS: Readonly<Record<string, string>> = {
  primary: 'Buttons',
  ring: 'Focus ring',
  'primary-text': 'Links and text',
  'terminal-key-border': 'Key borders',
};

/** Apply the colors to a theme stylesheet exactly as `netscript ui:theme` does. */
export function applyBrand(existingCss: string, preset: string, colors: BrandColors): BrandOutcome {
  const given = [colors.primary, colors.primaryDark].filter(Boolean);
  if (!given.length || given.some((color) => !CSS_COLOR.test(color))) {
    return { css: '', message: 'Enter a CSS color, for example #0b5fff.', shades: [] };
  }
  try {
    const { css, contrast, adjustments, darkPrimary } = generateBrandTheme({
      existingCss,
      preset,
      ...(colors.primary ? { primary: colors.primary } : {}),
      ...(colors.primaryDark ? { primaryDark: colors.primaryDark } : {}),
    });
    return {
      css: css.slice(css.indexOf(BRAND_THEME_START_MARKER)),
      message: `All ${contrast.checks} contrast pairs pass in light and dark.`,
      shades: adjustments.map(({ scheme, role, applied }) => ({
        label: `${ROLE_LABELS[role] ?? role}, ${scheme} mode`,
        color: applied,
      })),
      dark: darkPrimary,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      css: '',
      message: message.replace('--primary-dark', 'dark').replace('--primary ', ''),
      shades: [],
    };
  }
}

const sources = new Map<string, Promise<string>>();

/** Load the stylesheet that an app of this theme starts with, then apply the colors. */
export async function brandTheme(preset: string, colors: BrandColors): Promise<BrandOutcome> {
  let source = sources.get(preset);
  if (!source) {
    source = fetch(new URL(`../presets/${preset}.source.txt`, import.meta.url)).then((response) => {
      if (!response.ok) throw new Error(`Cannot load the ${preset} theme. Try again.`);
      return response.text();
    });
    sources.set(preset, source);
    source.catch(() => sources.delete(preset));
  }
  return applyBrand(await source, preset, colors);
}
