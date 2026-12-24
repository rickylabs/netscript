/** The site build lists the tokens that can move from theme to theme. */
import { tokenResolver } from '../generate.ts';
import type { MorphNames } from './edit/morph.ts';

const LENGTH = /^(?:0|-?[\d.]+(?:px|rem))$/;
const COLOR =
  /^(?:#[\da-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|color|color-mix)\(.*\)|transparent|white|black)$/i;

type Tokens = Readonly<Record<string, string>>;

/**
 * Only a token that every look has, always as a length or always as a color, gets a type. Without a
 * value a typed token is zero or see-through, so a component would lose its fallback. `css` holds
 * the components: a token that none of them reads would only cost time.
 */
export function morphNames(looks: readonly Tokens[], css: string): MorphNames {
  const read = new Set([...css.matchAll(/var\(\s*--ns-([\w-]+)/g)].map(([, name]) => name));
  const resolvers = looks.map(tokenResolver);
  const isAlways = (name: string, kind: RegExp): boolean =>
    looks.every((look, index) => {
      if (!(name in look)) return false;
      try {
        return kind.test(resolvers[index](name));
      } catch {
        return false;
      }
    });
  const values = (name: string) => new Set(resolvers.map((resolve) => resolve(name)));
  const names = Object.keys(looks[0]).filter((name) => read.has(name)).sort();
  const of = (kind: RegExp): readonly string[] =>
    names.filter((name) => isAlways(name, kind) && values(name).size > 1)
      .map((name) => `--ns-${name}`);
  return { lengths: of(LENGTH), colors: of(COLOR) };
}
