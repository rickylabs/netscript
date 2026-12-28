/** The colours of the landing page for the rest of the documentation. */
import { join } from '@std/path';
import { APP_ROOT } from './app.ts';

export interface Palette {
  readonly light: ReadonlyMap<string, string>;
  readonly dark: ReadonlyMap<string, string>;
}

/** Colours of notes, which the landing page has no use for. */
const NOTES: Readonly<Record<keyof Palette, readonly [string, string][]>> = {
  light: [['--info', '#125e9c'], ['--warn', '#855009'], ['--warn-soft', '#fbf1db']],
  dark: [['--info', '#91c9ff'], ['--warn', '#f4c275'], ['--warn-soft', '#342816']],
};

/** The names of the variables that `css` reads. */
export function readersOf(css: string): Set<string> {
  return new Set(Array.from(css.matchAll(/var\(\s*(--[\w-]+)/g), (match) => match[1]));
}

function readAll(): Palette {
  const css = Deno.readTextFileSync(join(APP_ROOT, 'landing/styles/tokens.css'))
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = Array.from(css.matchAll(/([^{}]+)\{([^{}]+)\}/g), ([, selector, body]) => ({
    selectors: selector.split(',').map((part) => part.trim().replaceAll('"', "'")),
    values: Array.from(
      body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g),
      // In the documentation `--line` is a whole border, so the colour of a thin line is `--hair`.
      ([, name, value]): [string, string] => [name === '--line' ? '--hair' : name, value.trim()],
    ),
  }));
  const of = (selector: string) =>
    blocks.filter(({ selectors }) => selectors.includes(selector)).flatMap((b) => b.values);
  return {
    light: new Map([...of(':root'), ...NOTES.light]),
    dark: new Map([...of("[data-scheme='dark']"), ...NOTES.dark]),
  };
}

/** The values that `css` uses, with the ones that they point to. */
export function paletteFor(css: string): Palette {
  const { light, dark } = readAll();
  const used = readersOf(css);
  for (let size = -1; size < used.size;) {
    size = used.size;
    for (const [name, value] of [...light, ...dark]) {
      if (used.has(name)) { for (const reader of readersOf(value)) used.add(reader); }
    }
  }
  const only = (values: ReadonlyMap<string, string>) =>
    new Map([...values].filter(([name]) => used.has(name)));
  return { light: only(light), dark: only(dark) };
}

export const declarations = (values: ReadonlyMap<string, string>): string =>
  [...values].map((pair) => pair.join(':')).join(';');

/** The rules that a sheet needs in front of it. A part of a page can have the other scheme. */
export function buildPalette(css: string): string {
  const { light, dark } = paletteFor(css);
  return `:root,[data-scheme='light']{${declarations(light)}}[data-scheme='dark']{${
    declarations(dark)
  }}`;
}
