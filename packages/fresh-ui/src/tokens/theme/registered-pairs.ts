import Color from 'npm:colorjs.io@0.5.2';
import { pairs } from '../assets/quality.generated.ts';
import { hexOf, sourceOver } from './color-math.ts';
import { closestShade, leastContrast, ROUNDING_LOSS } from './contrast-shades.ts';
import type { CssTokenScheme } from './theme-contract.ts';

/** Reads the color of a role, or `undefined` when the theme has no such color. */
export type ColorOfRole = (role: string) => Color | undefined;

/** A registered foreground that fails on the new colors, and the shade that passes. */
export interface PairCorrection {
  readonly role: string;
  readonly requested: Color;
  readonly applied: Color;
  readonly minimum: number;
}

interface PairInput {
  readonly scheme: CssTokenScheme;
  /** Names of the theme in the registry of contrast pairs. */
  readonly presets: ReadonlySet<string>;
  readonly before: ColorOfRole;
  readonly after: ColorOfRole;
  /** The role that a role refers to, if its value is only a reference. */
  readonly referenceOf: (role: string) => string | undefined;
}

/** Registered pairs of a theme and a scheme, by foreground. Inactive text has no minimum. */
function pairsOf(presets: ReadonlySet<string>, scheme: CssTokenScheme) {
  const active = pairs.pairs.filter((pair) =>
    !pair.exemption && (!pair.schemes || pair.schemes.includes(scheme)) &&
    (!pair.presets || pair.presets.some((id) => presets.has(id)))
  );
  return Map.groupBy(active, ({ foreground }) => foreground);
}

/** The color that a reader sees behind the foreground: the page, with each layer painted on it. */
function painted(colorOf: ColorOfRole, layers: readonly string[]): Color | undefined {
  return layers.reduce<Color | undefined>((below, layer) => {
    const paint = colorOf(layer);
    return below && paint && sourceOver(paint, below);
  }, colorOf('bg'));
}

/** Every surface on which the registry of contrast pairs has a foreground, in the new colors. */
export function registeredGrounds(
  role: string,
  { scheme, presets, after }: Pick<PairInput, 'scheme' | 'presets' | 'after'>,
): readonly Color[] {
  return (pairsOf(presets, scheme).get(role) ?? []).flatMap(({ background }) =>
    painted(after, background) ?? []
  );
}

/** The color as hex holds it. */
const rounded = (color: Color): Color => new Color(hexOf(color));

/**
 * Find every registered foreground that the new colors made too weak, with its closest passing
 * shade.
 *
 * `tokens/contrast-pairs.json` lists which text, line and chart color stands on which surface in
 * each theme. The check of a shipped theme uses the same list, so a new pair needs no change here.
 * A pair that failed in the theme itself, or whose colors did not change, is left alone.
 */
export function correctRegisteredPairs(input: PairInput): readonly PairCorrection[] {
  const { scheme, before, after, referenceOf } = input;
  const failing = new Map<string, PairCorrection>();
  for (const [role, rows] of pairsOf(input.presets, scheme)) {
    const ink = after(role);
    const oldInk = before(role);
    if (!ink || !oldInk) continue;
    const grounds: Color[] = [];
    let minimum = 0;
    let weakest: { readonly ink: Color; readonly spare: number } | undefined;
    for (const row of rows) {
      const ground = painted(after, row.background);
      const oldGround = painted(before, row.background);
      if (!ground || !oldGround) continue;
      const oldPaint = sourceOver(oldInk, oldGround);
      if (leastContrast(oldPaint, [oldGround]) < row.minimum) continue;
      minimum = Math.max(minimum, row.minimum);
      const paint = sourceOver(ink, ground);
      const changed = hexOf(paint) !== hexOf(oldPaint) || hexOf(ground) !== hexOf(oldGround);
      const translucent = [role, ...row.background].some((name) => Number(after(name)?.alpha) < 1);
      // The stylesheet carries every color as `oklch()` and as hex. Both have to pass.
      for (const written of [(color: Color) => color, rounded]) {
        const surface = written(ground);
        const shown = written(paint);
        grounds.push(surface);
        const spare = leastContrast(shown, [surface]) - row.minimum -
          (translucent ? ROUNDING_LOSS : 0);
        if (changed && spare < (weakest?.spare ?? 0)) weakest = { ink: shown, spare };
      }
    }
    if (!weakest) continue;
    const applied = closestShade(weakest.ink, grounds, minimum);
    if (applied && hexOf(applied) !== hexOf(weakest.ink)) {
      failing.set(role, { role, requested: weakest.ink, applied, minimum });
    }
  }
  // A reference is correct as soon as its role is.
  return [...failing.values()].filter(({ role }) => !failing.has(referenceOf(role) ?? ''));
}
