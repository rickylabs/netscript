/**
 * Write the stylesheets of the package as modules, because JSR packages cannot import CSS.
 *
 * `deno task styles:build` writes the modules. `deno task styles:check` fails when one is old.
 */
import { fromFileUrl, join } from '@std/path';

const STYLES = fromFileUrl(new URL('../src/styles/', import.meta.url));
/** Every stylesheet starts with the same order, because Vite can load them in any order. */
const ORDER = '@layer ns-chart.base, ns-chart.axis, ns-chart.question;';

interface Sheet {
  readonly layer: 'base' | 'axis' | 'question';
  readonly parts: readonly string[];
}

/** The modules and the files that each one contains, in order. */
export const SHEETS: Readonly<Record<string, Sheet>> = {
  base: { layer: 'base', parts: ['base/roles.css', 'base/fills.css', 'base/frame.css'] },
  axis: {
    layer: 'axis',
    parts: [
      'axis/scale.css',
      'axis/bars.css',
      'axis/lines.css',
      'axis/texts.css',
      'axis/reading.css',
      'axis/readouts.css',
      'axis/controls.css',
    ],
  },
  marks: { layer: 'axis', parts: ['marks/marks.css'] },
  'over-time': { layer: 'question', parts: ['question/over-time.css'] },
  spread: { layer: 'question', parts: ['question/spread.css'] },
};

/** Remove the comments and the space that a browser does not need. */
function compact(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([{};,]) ?/g, '$1')
    .replace(/([\w-]): /g, '$1:')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')')
    .replace(/;}/g, '}')
    .trim();
}

/** Start a line for each rule of the layer, so a change stays small in a diff. */
function oneRuleEach(css: string): string {
  let depth = 0;
  return css.replace(/[{}]/g, (brace) => {
    depth += brace === '{' ? 1 : -1;
    return brace === '}' && !depth ? '}\n' : brace;
  });
}

/** The CSS of one stylesheet, as a browser loads it. */
export async function stylesheetText(name: string): Promise<string> {
  const { layer, parts } = SHEETS[name];
  const sources = await Promise.all(parts.map((part) => Deno.readTextFile(join(STYLES, part))));
  return `${ORDER}\n@layer ns-chart.${layer} {\n${oneRuleEach(compact(sources.join('\n')))}}\n`;
}

/** The text of one generated module. */
export async function stylesheetModule(name: string): Promise<string> {
  const literal = (await stylesheetText(name)).replace(/[\\`$]/g, '\\$&');
  return `// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.\n` +
    `const css: string = \`${literal}\`;\n\nexport default css;\n`;
}

if (import.meta.main) {
  const checking = Deno.args.includes('--check');
  const old: string[] = [];
  for (const name of Object.keys(SHEETS)) {
    const file = join(STYLES, `${name}.sheet.ts`);
    const text = await stylesheetModule(name);
    if (await Deno.readTextFile(file).catch(() => '') === text) continue;
    old.push(`src/styles/${name}.sheet.ts`);
    if (!checking) await Deno.writeTextFile(file, text);
  }
  if (checking && old.length) {
    throw new Error(
      `${old.join(', ')} does not match the CSS files. Run \`deno task styles:build\`.`,
    );
  }
}
