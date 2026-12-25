/** The site build lists the tokens that can move from theme to theme. */
import { tokenResolver } from '../generate.ts';
import type { MorphNames } from './edit/morph.ts';

const LENGTH = /^(?:0|-?[\d.]+(?:px|rem))$/;
const COLOR =
  /^(?:#[\da-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|color|color-mix)\(.*\)|transparent|white|black)$/i;

type Tokens = Readonly<Record<string, string>>;

/**
 * Only a token that is a length in every look, or a color in every look, has a way between two
 * values. `css` holds the components: a token that none of them reads would only cost time.
 */
export function morphNames(looks: readonly Tokens[], css: string): MorphNames {
  const read = new Set([...css.matchAll(/var\(\s*--ns-([\w-]+)/g)].map(([, name]) => name));
  const resolvers = looks.map(tokenResolver);
  const isAlways = (name: string, kind: RegExp): boolean =>
    looks.every((look, index) => {
      if (!(name in look)) return true;
      try {
        return kind.test(resolvers[index](name));
      } catch {
        return false;
      }
    });
  const values = (name: string) =>
    new Set(resolvers.flatMap((resolve, index) => name in looks[index] ? [resolve(name)] : []));
  const names = [...new Set(looks.flatMap(Object.keys))].filter((name) => read.has(name)).sort();
  const of = (kind: RegExp): readonly string[] =>
    names.filter((name) => isAlways(name, kind) && values(name).size > 1)
      .map((name) => `--ns-${name}`);
  return { lengths: of(LENGTH), colors: of(COLOR) };
}
