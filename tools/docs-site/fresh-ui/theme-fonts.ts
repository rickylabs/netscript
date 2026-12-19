/**
 * Host the fonts of every shipped theme on the docs site.
 *
 * A generated app loads its theme fonts from the imports in `registry/theme/fonts.json`. The
 * builder preview shows the same families and weights from this site, so a reader's browser sends
 * no request to a font provider. Run the script after `fonts.json` changes:
 *
 *   deno run --allow-read --allow-write \
 *     --allow-net=fonts.googleapis.com,fonts.gstatic.com,raw.githubusercontent.com \
 *     tools/docs-site/fresh-ui/theme-fonts.ts
 *
 * @module
 */
import { fromFileUrl, join } from '@std/path';

const ROOT = fromFileUrl(new URL('../../../', import.meta.url));
const MANIFEST = join(ROOT, 'packages/fresh-ui/registry/theme/fonts.json');
/** Committed output: one stylesheet per theme, the WOFF2 files and their license. */
export const THEME_FONTS: string = join(ROOT, 'docs/site/assets/fonts/themes');
/** Families the docs shell already hosts; the preview reuses those files. */
const HOSTED: Readonly<Record<string, string>> = {
  'Host Grotesk': '../host-grotesk-latin.woff2',
  'Fragment Mono': '../fragment-mono-400-normal.woff2',
};
/** Google Fonts selects the file format from the browser; this one gets variable WOFF2 subsets. */
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** One family of a theme with the weights its stylesheet imports. */
export interface ThemeFont {
  readonly family: string;
  /** Extra axis values, for example `9..40` for the optical size of DM Sans. */
  readonly opticalSize?: string;
  readonly weights: readonly number[];
}

/** Read families, weights and optical sizes from Google Fonts `css2` import URLs. */
export function parseFontImports(urls: readonly string[]): ThemeFont[] {
  return urls.flatMap((url) =>
    new URL(url).searchParams.getAll('family').map((value) => {
      const match = /^([^:]+):(opsz,)?wght@(.+)$/.exec(value);
      if (!match) throw new Error(`Unsupported theme font import: ${value}`);
      const tuples = match[3].split(';').map((tuple) => tuple.split(','));
      return {
        family: match[1],
        ...(match[2] ? { opticalSize: tuples[0][0] } : {}),
        weights: tuples.map((tuple) => Number(tuple.at(-1))),
      };
    })
  ).sort((a, b) => a.family.localeCompare(b.family));
}

/** Fonts per theme id, from the manifest that generated apps use. */
export async function themeFonts(): Promise<Map<string, ThemeFont[]>> {
  const { imports }: { imports: Record<string, string[]> } = JSON.parse(
    await Deno.readTextFile(MANIFEST),
  );
  return new Map(Object.entries(imports).map(([id, urls]) => [id, parseFontImports(urls)]));
}

interface Subset {
  readonly url: string;
  readonly unicodeRange: string;
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response;
}

/** Resolve the Latin subset of each weight. A variable family answers with one file for all. */
async function latinSubsets(font: ThemeFont): Promise<Map<number, Subset>> {
  const axes = font.opticalSize ? 'opsz,wght' : 'wght';
  const values = font.weights.map((weight) =>
    font.opticalSize ? `${font.opticalSize},${weight}` : weight
  ).join(';');
  const family = font.family.replaceAll(' ', '+');
  const css = await (await get(
    `https://fonts.googleapis.com/css2?family=${family}:${axes}@${values}&display=swap`,
  )).text();
  const subsets = new Map<number, Subset>();
  for (const [, body] of css.matchAll(/\/\* latin \*\/\s*@font-face \{([^}]+)\}/g)) {
    const url = /url\((https:[^)]+\.woff2)\)/.exec(body)?.[1];
    const weight = Number(/font-weight: (\d+);/.exec(body)?.[1]);
    const unicodeRange = /unicode-range: ([^;]+);/.exec(body)?.[1];
    if (url && weight && unicodeRange) subsets.set(weight, { url, unicodeRange });
  }
  const missing = font.weights.filter((weight) => !subsets.has(weight));
  if (missing.length) throw new Error(`${font.family} has no Latin subset for ${missing}`);
  return subsets;
}

const slug = (family: string): string => family.toLowerCase().replaceAll(' ', '-');

/** `@font-face` rules for one theme, limited to the weights that its app imports. */
function fontFaces(
  fonts: readonly ThemeFont[],
  files: ReadonlyMap<string, { readonly file: string; readonly unicodeRange: string }>,
): string {
  return fonts.flatMap(({ family, weights }) =>
    weights.map((weight) => {
      const { file, unicodeRange } = files.get(`${family} ${weight}`)!;
      return `@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url(${file}) format('woff2');
  unicode-range: ${unicodeRange};
}
`;
    })
  ).join('\n');
}

/** Collect the copyright notices, after checking the license of each family. */
async function licenseText(families: readonly string[]): Promise<string> {
  let license: string | undefined;
  const notices = await Promise.all(families.map(async (family) => {
    const text = (await (await get(
      `https://raw.githubusercontent.com/google/fonts/main/ofl/${
        slug(family).replaceAll('-', '')
      }/OFL.txt`,
    )).text()).replaceAll('\r\n', '\n');
    const start = text.indexOf('-----------------------------------------------------------');
    const body = text.slice(start).replace(/\s+/g, ' ').trim();
    if (start < 0 || !body.includes('SIL OPEN FONT LICENSE Version 1.1')) {
      throw new Error(`${family} is not published under the SIL Open Font License 1.1`);
    }
    license ??= text.slice(start).trim();
    const notice = text.slice(0, start).split('\n').map((line) => line.trim())
      .filter((line) => /^copyright/i.test(line)).join('\n');
    if (!notice) throw new Error(`${family} has no copyright notice`);
    return `${family}\n${notice}`;
  }));
  return `The font files in this folder are licensed under the SIL Open Font License, Version 1.1.\n\n${
    notices.join('\n\n')
  }\n\n${license}\n`;
}

/** Download the subsets once per family and write one stylesheet per theme. */
async function vendorThemeFonts(): Promise<void> {
  const themes = await themeFonts();
  const families = new Map<string, ThemeFont>();
  for (const font of [...themes.values()].flat()) {
    const known = families.get(font.family);
    families.set(font.family, {
      ...known,
      ...font,
      weights: [...new Set([...(known?.weights ?? []), ...font.weights])].sort((a, b) => a - b),
    });
  }
  await Deno.remove(THEME_FONTS, { recursive: true }).catch((error) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
  await Deno.mkdir(THEME_FONTS, { recursive: true });
  const files = new Map<string, { file: string; unicodeRange: string }>();
  let bytes = 0;
  await Promise.all([...families.values()].map(async (font) => {
    const subsets = await latinSubsets(font);
    for (const [weight, { url, unicodeRange }] of subsets) {
      const shared = [...subsets.values()].filter((subset) => subset.url === url).length > 1;
      const name = `${slug(font.family)}-${shared ? 'latin' : weight}.woff2`;
      files.set(`${font.family} ${weight}`, { file: HOSTED[font.family] ?? name, unicodeRange });
      if (HOSTED[font.family] || (shared && weight !== font.weights[0])) continue;
      const content = new Uint8Array(await (await get(url)).arrayBuffer());
      bytes += content.byteLength;
      await Deno.writeFile(join(THEME_FONTS, name), content);
    }
  }));
  for (const [id, fonts] of themes) {
    await Deno.writeTextFile(join(THEME_FONTS, `${id}.css`), fontFaces(fonts, files));
  }
  await Deno.writeTextFile(
    join(THEME_FONTS, 'OFL.txt'),
    await licenseText([...families.keys()].filter((family) => !HOSTED[family]).sort()),
  );
  console.log(`Theme fonts: ${families.size} families, ${themes.size} themes, ${bytes} bytes`);
}

if (import.meta.main) await vendorThemeFonts();
