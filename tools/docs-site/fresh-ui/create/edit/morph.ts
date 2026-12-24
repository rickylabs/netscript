/**
 * Sizes and colors of a theme move to their next value.
 *
 * The site build lists the tokens that every theme has as a length or as a color. Once the browser
 * knows their type, one animation on the root element moves all of them.
 */
import { calm } from '../../../../../apps/docs/landing/client/motion.ts';
import { twice } from '../../../../../apps/docs/landing/client/files.ts';

export interface MorphNames {
  readonly lengths: readonly string[];
  readonly colors: readonly string[];
}

const MORPH_MS = 320;
/** The way from a radius without a limit would jump, so it starts here. */
const PILL = '28px';

const root = document.documentElement;
let names: readonly string[] = [];
let animation: Animation | undefined;

/** Load the names. Until then, and in a browser without typed properties, a look changes at once. */
export async function prepareMorph(address: URL): Promise<void> {
  if (!CSS.registerProperty) return;
  const { lengths, colors } = await twice(async (): Promise<MorphNames> => {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`The names did not load: ${response.status}.`);
    return await response.json();
  });
  for (const name of lengths) {
    CSS.registerProperty({ name, syntax: '<length>', inherits: true, initialValue: '0px' });
  }
  for (const name of colors) {
    CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue: 'transparent' });
  }
  names = [...lengths, ...colors];
}

const measure = (): readonly string[] => {
  const style = getComputedStyle(root);
  return names.map((name) => style.getPropertyValue(name));
};

/** Call it before the look changes. The result starts the way to the new values. */
export function morph(): () => void {
  animation?.cancel();
  animation = undefined;
  if (calm.matches || !names.length) return () => {};
  const before = measure();
  return () => {
    const after = measure();
    const from: Record<string, string> = {};
    const to: Record<string, string> = {};
    names.forEach((name, index) => {
      if (before[index] === after[index]) return;
      const isPill = name.includes('radius') && parseFloat(before[index]) > 200;
      from[name] = isPill ? PILL : before[index];
      to[name] = after[index];
    });
    if (!Object.keys(from).length) return;
    animation = root.animate([from, to], {
      duration: MORPH_MS,
      easing: 'cubic-bezier(.2, 0, 0, 1)',
    });
  };
}
