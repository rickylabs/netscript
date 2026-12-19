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

/** The outcome of one color on one theme. A refused color leaves the theme unchanged. */
export interface BrandOutcome {
  /** The override block that `ui:theme` appends to `assets/tokens.css`, or an empty string. */
  readonly css: string;
  /** What the builder reports next to the field. */
  readonly message: string;
  /** Contrast pairs that a refused color fails, in the wording of the CLI. */
  readonly failures: readonly string[];
}

/** Characters of a CSS color. A shared link therefore cannot add shell syntax to the command. */
const CSS_COLOR = /^[#\w.,%()/+ -]{1,64}$/;

/** Apply `--primary` to a theme stylesheet exactly as `netscript ui:theme` does. */
export function applyBrand(existingCss: string, preset: string, primary: string): BrandOutcome {
  if (!CSS_COLOR.test(primary)) {
    return { css: '', message: 'Enter a CSS color, for example #0b5fff.', failures: [] };
  }
  try {
    const { css, changedTokens, contrast } = generateBrandTheme({ existingCss, preset, primary });
    return {
      css: css.slice(css.indexOf(BRAND_THEME_START_MARKER)),
      message:
        `${changedTokens.length} tokens change. ${contrast.passed} of ${contrast.checks} contrast pairs pass in light and dark.`,
      failures: [],
    };
  } catch (error) {
    const lines = (error instanceof Error ? error.message : String(error)).split('\n');
    const failures = lines.filter((line) => line.startsWith('  - ')).map((line) => line.slice(4));
    return {
      css: '',
      message: failures.length
        ? `Refused. ${failures.length} contrast ${
          failures.length > 1 ? 'pairs fail' : 'pair fails'
        }:`
        : lines[0],
      failures,
    };
  }
}

const sources = new Map<string, Promise<string>>();

/** Load the stylesheet that an app of this theme starts with, then apply the color. */
export async function brandTheme(preset: string, primary: string): Promise<BrandOutcome> {
  let source = sources.get(preset);
  if (!source) {
    source = fetch(new URL(`../presets/${preset}.source.txt`, import.meta.url)).then((response) => {
      if (!response.ok) throw new Error(`Cannot load the ${preset} theme. Try again.`);
      return response.text();
    });
    sources.set(preset, source);
    source.catch(() => sources.delete(preset));
  }
  return applyBrand(await source, preset, primary);
}
