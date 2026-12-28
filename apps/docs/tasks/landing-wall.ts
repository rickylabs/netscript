/**
 * The files behind the wall of the Components chapter. Its script has the components. Its sheet has
 * their styles, their other forms, and a rule for each value of a theme. The styles come from the
 * functions behind the command line, so the page shows what an app gets.
 */
import { join, toFileUrl } from '@std/path';
import { buildRegistryCss } from '@netscript/fresh-ui/css';
import axis from '../../../packages/charts/src/styles/axis.sheet.ts';
import base from '../../../packages/charts/src/styles/base.sheet.ts';
import figure from '../../../packages/charts/src/styles/figure.sheet.ts';
import hours from '../../../packages/charts/src/styles/hours.sheet.ts';
import marks from '../../../packages/charts/src/styles/marks.sheet.ts';
import matrix from '../../../packages/charts/src/styles/matrix.sheet.ts';
import overTime from '../../../packages/charts/src/styles/over-time.sheet.ts';
import share from '../../../packages/charts/src/styles/share.sheet.ts';
import { COMPONENT_FORMS } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { applyBrand } from '../../../tools/docs-site/fresh-ui/brand.ts';
import { BASE_THEME, FORMS, VALUES } from '../landing/data/components.ts';
import { APP_ROOT } from './app.ts';
import { REPO_ROOT } from './options.ts';
import { minifyCss } from './styles.ts';

/** The registry items on the wall. */
const ITEMS = [
  'avatar',
  'badge',
  'button',
  'calendar',
  'card',
  'form-field',
  'icon-button',
  'input',
  'item',
  'message',
  'prompt-input',
  'questionnaire',
  'select',
  'switch',
  'tool-approval-card',
];

const SCHEMES = ['light', 'dark'] as const;
export type Declarations = ReadonlyMap<string, string>;
export type ValueStyles = Readonly<Record<(typeof SCHEMES)[number], Declarations>>;

/** The tokens that these settings change, for each scheme. */
export async function readTokens(settings: ThemeSettings): Promise<ValueStyles> {
  const theme = join(REPO_ROOT, `packages/fresh-ui/registry/theme/presets/${BASE_THEME}.css`);
  const { css, message } = applyBrand(await Deno.readTextFile(theme), BASE_THEME, settings);
  if (message) throw new Error(message);
  const styles = { light: new Map<string, string>(), dark: new Map<string, string>() };
  for (
    const [, selector, body] of css.replace(/\/\*.*?\*\//gs, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)
  ) {
    const scheme = selector.includes(':root') ? 'light' : 'dark';
    for (const [, name, value] of body.matchAll(/([\w-]+):\s*([^;]+);/g)) {
      styles[scheme].set(name, value.replace(/\s+/g, ' ').trim());
    }
  }
  return styles;
}

/** A rule for each value. A part of the wall reads it from its attributes. */
async function valueRules(): Promise<string> {
  const rules: string[] = [];
  for (const { name, choices } of VALUES) {
    for (const { id, settings } of choices) {
      if (Object.keys(settings).length === 0) continue;
      const { light, dark } = await readTokens(settings);
      const both = new Map([...light].filter(([token, value]) => dark.get(token) === value));
      // Three attributes, like the rules of the theme. The later rule wins.
      const part = `:root[data-value-${name}='${id}']`;
      const write = (tokens: Declarations, selector: string) => {
        const text = [...tokens].filter(([token]) => tokens === both || !both.has(token))
          .map(([token, value]) => `${token}:${value}`).join(';');
        if (text) rules.push(`${selector}{${text}}`);
      };
      write(both, `${part}[data-scheme]`);
      write(light, `${part}[data-scheme='light']`);
      write(dark, `${part}[data-scheme='dark']`);
    }
  }
  return rules.join('\n');
}

async function formRules(): Promise<string> {
  const folder = join(REPO_ROOT, 'packages/fresh-ui/registry/forms');
  const files = Object.entries(FORMS).filter(([name]) => name in COMPONENT_FORMS)
    .flatMap(([name, forms]) => forms.map((form) => join(folder, name, `${form}.css`)));
  return (await Promise.all(files.map((file) => Deno.readTextFile(file)))).join('\n');
}

/** What the wall imports. Nothing on it shows code, so it does without the 60 KB of syntax colours. */
async function wallConfig(): Promise<string> {
  const read = async (path: string) => JSON.parse(await Deno.readTextFile(join(REPO_ROOT, path)));
  const { catalog } = await read('deno.json');
  const imports: Record<string, string> = {
    '@registry/': toFileUrl(join(REPO_ROOT, 'packages/fresh-ui/registry')).href + '/',
  };
  for (const name of ['preact', '@preact/signals', 'clsx', 'tailwind-merge']) {
    imports[name] = `npm:${name}@${catalog[name]}`;
  }
  for (const path of ['hooks', 'jsx-runtime']) {
    imports[`preact/${path}`] = `${imports.preact}/${path}`;
  }
  for (const folder of ['charts', 'fresh-ui']) {
    const { name, exports } = await read(`packages/${folder}/deno.json`);
    for (const [path, file] of Object.entries<string>(exports)) {
      imports[name + path.slice(1)] = toFileUrl(join(REPO_ROOT, 'packages', folder, file)).href;
    }
  }
  return JSON.stringify({
    imports,
    catalog,
    lock: false,
    compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'preact' },
  });
}

/** A chat message can color code, and brings every language for it. The wall shows no code. */
const HIGHLIGHTER = 'highlight.js/lib/common';

function withoutHighlighter(script: string): string {
  const parts = script.split(new RegExp(`import (\\w+) from ?"${HIGHLIGHTER}";`));
  if (parts.length !== 3) throw new Error(`Expected one import of ${HIGHLIGHTER} in the wall.`);
  const [before, name, after] = parts;
  return `${before}const ${name}={};${after}`;
}

/** The script of the wall. The app compiles its JSX for the server, and this one is for a browser. */
export async function wallScript(): Promise<string> {
  const folder = await Deno.makeTempDir({ prefix: 'landing-wall-' });
  try {
    const config = join(folder, 'deno.json');
    await Deno.writeTextFile(config, await wallConfig());
    const { success, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        'bundle',
        `--config=${config}`,
        '--platform=browser',
        '--minify',
        `--external=${HIGHLIGHTER}`,
        `--outdir=${folder}`,
        join(APP_ROOT, 'landing/client/wall/mount.tsx'),
      ],
      stdout: 'null',
      stderr: 'piped',
    }).output();
    if (!success) throw new Error(new TextDecoder().decode(stderr));
    return withoutHighlighter(await Deno.readTextFile(join(folder, 'mount.js')));
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/** The sheet of the wall. Each part on it is the root of its own theme. */
export async function wallStyles(): Promise<string> {
  const [forms, values, wall] = await Promise.all([
    formRules(),
    valueRules(),
    Deno.readTextFile(join(APP_ROOT, 'landing/styles/wall.css')),
  ]);
  const charts = [base, figure, matrix, axis, marks, overTime, share, hours].join('\n');
  const readers = [...(charts + forms + values + wall).matchAll(/var\(\s*(--ns-[\w-]+)/g)]
    .map(([, name]) => name);
  const theme = buildRegistryCss({ theme: BASE_THEME, components: ITEMS, readers });
  const css = [charts, theme, forms, values].join('\n').replaceAll(':root', '[data-part-theme]');
  return minifyCss(`${css}\n${wall}`);
}
