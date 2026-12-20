import { roles } from '../content/diagrams/svg.ts';
/**
 * Removes the styles that no page can use.
 *
 * The site has one theme. A component of the registry also has rules for other themes, and a theme
 * has a value for every component. Both are a third of the styles that a page would load.
 */
import { join } from '@std/path';
import type { Plugin, UserConfig } from 'vite';

type Styles = NonNullable<UserConfig['css']>;

/** Drops the rules that apply to a theme of the Studio family only. */
export const ONE_THEME: Styles = {
  postcss: {
    plugins: [{
      postcssPlugin: 'docs:one-theme',
      Rule(rule) {
        // RelatedPages uses only the Card root, and CalloutBox omits actions and close buttons.
        if (
          rule.selectors.every((selector) =>
            /\.ns-(?:card|panel)__/.test(selector) ||
            selector.includes('.ns-alert__close') ||
            selector.includes('.ns-alert__actions')
          )
        ) {
          rule.remove();
          return;
        }
        if (rule.selector.includes("[data-theme='studio")) rule.remove();
      },
    }],
  },
};

/** Values read by icon markup, inline diagrams, lazy drawing styles, and the theme builder stylesheet. */
const EXTERNAL_VALUES = [
  '--ns-icon-stroke-width',
  '--ns-input-border',
  '--ns-radius-input',
  ...Object.values(roles).map((name) => '--ns-' + name),
];

/** The values that the drawings and the styles of single pages read. */
export async function readValueNames(...paths: readonly string[]): Promise<readonly string[]> {
  const names = new Set<string>();
  for (const path of paths) {
    const files = (await Deno.stat(path)).isDirectory
      ? (await Array.fromAsync(Deno.readDir(path))).map(({ name }) => join(path, name))
      : [path];
    for (const file of files) {
      const source = await Deno.readTextFile(file);
      for (const [, name] of source.matchAll(/var\(\s*(--[\w-]+)/g)) names.add(name);
    }
  }
  return [...names];
}

/** Drops the values of the theme that nothing reads. `readers` are the names that others read. */
export function usedValues(readers: readonly string[]): Plugin {
  return {
    name: 'docs:used-values',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue;
        const css = typeof file.source === 'string'
          ? file.source
          : new TextDecoder().decode(file.source);
        file.source = removeUnusedValues(css, readers);
      }
    },
  };
}

/** A value can be the only reader of another one, so the search repeats until nothing changes. */
export function removeUnusedValues(css: string, readers: readonly string[] = []): string {
  const used = new Set([...EXTERNAL_VALUES, ...readers]);
  for (const [, name] of css.matchAll(/var\(\s*(--[\w-]+)/g)) used.add(name);
  const result = css.replace(
    /(--ns-[\w-]+)\s*:[^;{}]*(?:;|(?=\}))/g,
    (declaration, name) => used.has(name) ? declaration : '',
  );
  return result === css ? css : removeUnusedValues(result, readers);
}
