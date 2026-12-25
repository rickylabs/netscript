/**
 * Sizes and colors of a theme move to their next value.
 *
 * The site build lists the tokens that are always a length or always a color. While the browser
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
let names: readonly { readonly name: string; readonly type: string }[] = [];
let animation: Animation | undefined;
/**
 * The types of the tokens that move now. At rest no token has a type: a typed token without a value
 * is zero or see-through, so a component would lose the value that it falls back to.
 */
let types: HTMLStyleElement | undefined;

/** Load the names. Until then a look changes at once. */
export async function prepareMorph(address: URL): Promise<void> {
  const { lengths, colors } = await twice(async (): Promise<MorphNames> => {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`The names did not load: ${response.status}.`);
    return await response.json();
  });
  names = [
    ...lengths.map((name) => ({
      name,
      type: `@property ${name}{syntax:'<length>';inherits:true;initial-value:0px}`,
    })),
    ...colors.map((name) => ({
      name,
      type: `@property ${name}{syntax:'<color>';inherits:true;initial-value:transparent}`,
    })),
  ];
}

const measure = (): readonly string[] => {
  const style = getComputedStyle(root);
  return names.map(({ name }) => style.getPropertyValue(name).trim());
};

function stop(): void {
  animation?.cancel();
  animation = undefined;
  types?.remove();
  types = undefined;
}

/**
 * Call it before the look changes. The result starts the way to the new values, except for a still
 * look. A look that comes during the way starts from the place where the last one is.
 */
export function morph(isStill: boolean): () => void {
  const before = isStill || calm.matches ? [] : measure();
  stop();
  if (!before.length) return () => {};
  return () => {
    const after = measure();
    const from: Record<string, string> = {};
    const to: Record<string, string> = {};
    let rules = '';
    names.forEach(({ name, type }, index) => {
      const [start, end] = [before[index], after[index]];
      if (!start || !end || start === end) return;
      const isPill = name.includes('radius') && parseFloat(start) > 200;
      from[name] = isPill ? PILL : start;
      to[name] = end;
      rules += type;
    });
    if (!rules) return;
    types = document.createElement('style');
    types.textContent = rules;
    document.head.append(types);
    animation = root.animate([from, to], {
      duration: MORPH_MS,
      easing: 'cubic-bezier(.2, 0, 0, 1)',
    });
    animation.onfinish = stop;
  };
}
