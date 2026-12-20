/**
 * Host the fonts of every shipped theme and every catalog font on the docs site.
 *
 * A generated app loads its theme fonts from `registry/theme/fonts.json` (or from `fontImports`
 * in `assets/theme-preset.json` when own fonts are configured). The builder preview shows the same
 * families and weights from this site, so a reader's browser sends no request to a font provider.
 * Run the script after `fonts.json` or `FONT_CATALOG` changes:
 *
 *   deno run --allow-read --allow-write \
 *     --allow-net=fonts.googleapis.com,fonts.gstatic.com,raw.githubusercontent.com \
 *     tools/docs-site/fresh-ui/theme-fonts.ts
 *
 * @module
 */
import { FONT_CATALOG, loadedFontWeights } from '@netscript/fresh-ui/token-config';
import { fromFileUrl, join } from '@std/path';

const ROOT = fromFileUrl(new URL('../../../', import.meta.url));
const MANIFEST = join(ROOT, 'packages/fresh-ui/registry/theme/fonts.json');
/** Committed output: one stylesheet per theme, the WOFF2 files and their license. */
export const THEME_FONTS: string = join(ROOT, 'docs/site/assets/fonts/themes');
/** Committed output: one stylesheet per catalog font, samples, catalog-only WOFF2 files, licenses. */
export const CATALOG_FONTS: string = join(ROOT, 'docs/site/assets/fonts/catalog');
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

/** One catalog font with its id and the weights that an app loads. */
export interface CatalogPreviewFont extends ThemeFont {
  readonly id: string;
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

/** Preview fonts per catalog id, with the same weights as an app that chooses the font. */
export function catalogPreviewFonts(): readonly CatalogPreviewFont[] {
  return FONT_CATALOG.map((entry) => ({
    id: entry.id,
    family: entry.family,
    ...(entry.opticalSize ? { opticalSize: entry.opticalSize } : {}),
    weights: loadedFontWeights(entry),
  }));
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
    const url = /url\((https:[^)]+)\) format\('woff2'\)/.exec(body)?.[1];
    const weight = Number(/font-weight: (\d+);/.exec(body)?.[1]);
    const unicodeRange = /unicode-range: ([^;]+);/.exec(body)?.[1];
    if (url && weight && unicodeRange) subsets.set(weight, { url, unicodeRange });
  }
  const missing = font.weights.filter((weight) => !subsets.has(weight));
  if (missing.length) throw new Error(`${font.family} has no Latin subset for ${missing}`);
  return subsets;
}

const slug = (family: string): string => family.toLowerCase().replaceAll(' ', '-');

interface FontFile {
  readonly file: string;
  readonly unicodeRange: string;
}

const fontFace = (family: string, weight: string, { file, unicodeRange }: FontFile): string =>
  `@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url(${file}) format('woff2');
  unicode-range: ${unicodeRange};
}
`;

/** `@font-face` rules for one theme, limited to the weights that its stylesheet imports. */
function themeFaces(fonts: readonly ThemeFont[], files: ReadonlyMap<string, FontFile>): string {
  return fonts.flatMap(({ family, weights }) =>
    weights.map((weight) => fontFace(family, String(weight), files.get(`${family} ${weight}`)!))
  ).join('\n');
}

/** `@font-face` rules for one catalog font: one for each file, with the weights that it holds. */
function catalogFaces(
  { family, weights }: ThemeFont,
  files: ReadonlyMap<string, FontFile>,
): string {
  const byFile = Map.groupBy(weights, (weight) => files.get(`${family} ${weight}`)!.file);
  return [...byFile.values()].map((held) => {
    const range = held.length > 1 ? `${held[0]} ${held.at(-1)}` : String(held[0]);
    return fontFace(family, range, files.get(`${family} ${held[0]}`)!);
  }).join('\n');
}

/** The characters of a sample: the name of the font, and the letters on its row. */
export const sampleText = (family: string): string => [...new Set(family + 'Ag')].sort().join('');

/**
 * One stylesheet with the name of every catalog font in that font. A list of fonts needs only these
 * letters, so it loads one small file instead of every font.
 */
async function fontSamples(fonts: readonly CatalogPreviewFont[]): Promise<string> {
  const rules = await Promise.all(fonts.map(async ({ id, family }) => {
    const query = `family=${family.replaceAll(' ', '+')}&text=${
      encodeURIComponent(sampleText(family))
    }`;
    const css = await (await get(`https://fonts.googleapis.com/css2?${query}`)).text();
    const url = /url\((https:[^)]+)\) format\('woff2'\)/.exec(css)?.[1];
    if (!url) throw new Error(`${family} has no sample`);
    const data = new Uint8Array(await (await get(url)).arrayBuffer()).toBase64();
    return `@font-face { font-family: 'Sample ${family}'; src: url(data:font/woff2;base64,${data}) format('woff2'); }
[data-font='${id}'] { font-family: 'Sample ${family}', var(--ns-font-sans); }
`;
  }));
  return `/* Generated by tools/docs-site/fresh-ui/theme-fonts.ts. */\n${rules.join('')}`;
}

interface LicenseBundle {
  readonly ofl?: string;
  readonly apache?: string;
}

/** Read quoted copyright strings, including escaped reserved font names in METADATA.pb. */
export function fontCopyrights(metadata: string): string[] {
  return [...metadata.matchAll(/copyright:\s*("(?:[^"\\]|\\.)*")/g)].map(([, value]) =>
    JSON.parse(value) as string
  );
}

/** The copyright notices that the files of a family carry, from the metadata of Google Fonts. */
async function fileNotices(path: string): Promise<string[]> {
  const meta = await (await get(
    `https://raw.githubusercontent.com/google/fonts/main/${path}/METADATA.pb`,
  )).text();
  return fontCopyrights(meta);
}

/** Collect license texts and copyright notices for the given families (OFL 1.1 or Apache 2.0). */
async function licenseFiles(families: readonly string[]): Promise<LicenseBundle> {
  let oflBody: string | undefined;
  let apacheBody: string | undefined;
  const oflNotices: string[] = [];
  const apacheNotices: string[] = [];

  for (const family of families) {
    const dir = slug(family).replaceAll('-', '');
    const oflResponse = await fetch(
      `https://raw.githubusercontent.com/google/fonts/main/ofl/${dir}/OFL.txt`,
      { headers: { 'user-agent': USER_AGENT } },
    );
    if (oflResponse.ok) {
      const text = (await oflResponse.text()).replaceAll('\r\n', '\n');
      const start = text.indexOf('-----------------------------------------------------------');
      const body = text.slice(start).replace(/\s+/g, ' ').trim();
      if (start < 0 || !body.includes('SIL OPEN FONT LICENSE Version 1.1')) {
        throw new Error(`${family} is not published under the SIL Open Font License 1.1`);
      }
      oflBody ??= text.slice(start).trim();
      const notice = text.slice(0, start).split('\n').map((line) => line.trim())
        .filter((line) => /^copyright/i.test(line));
      if (!notice.length) throw new Error(`${family} has no copyright notice`);
      const all = new Set([...notice, ...await fileNotices(`ofl/${dir}`)]);
      oflNotices.push(`${family}\n${[...all].join('\n')}`);
      continue;
    }

    const apacheResponse = await fetch(
      `https://raw.githubusercontent.com/google/fonts/main/apache/${dir}/LICENSE.txt`,
      { headers: { 'user-agent': USER_AGENT } },
    );
    if (apacheResponse.ok) {
      const text = (await apacheResponse.text()).replaceAll('\r\n', '\n').trim();
      if (!text.includes('Apache License') || !text.includes('Version 2.0')) {
        throw new Error(`${family} is not published under the Apache License 2.0`);
      }
      apacheBody ??= text;
      const notices = new Set(await fileNotices(`apache/${dir}`));
      if (!notices.size) throw new Error(`${family} has no copyright notice in METADATA.pb`);
      apacheNotices.push(`${family}\n${[...notices].join('\n')}`);
      continue;
    }

    throw new Error(`Could not locate OFL.txt or Apache LICENSE.txt for ${family}`);
  }

  return {
    ...(oflNotices.length > 0
      ? {
        ofl: `The fonts listed here are licensed under the SIL Open Font License, Version 1.1.\n\n${
          oflNotices.join('\n\n')
        }\n\n${oflBody}\n`,
      }
      : {}),
    ...(apacheNotices.length > 0
      ? {
        apache: `The fonts listed here are licensed under the Apache License, Version 2.0.\n\n${
          apacheNotices.join('\n\n')
        }\n\n${apacheBody}\n`,
      }
      : {}),
  };
}

/**
 * Download Latin subsets once per family and write stylesheets for both `themes/` and `catalog/`.
 * WOFF2 files used by any theme live in `themes/` and are shared with `catalog/` via `../themes/`.
 */
async function vendorThemeFonts(): Promise<void> {
  const themes = await themeFonts();
  const catalog = catalogPreviewFonts();

  const themeWeightsByFamily = new Map<string, Set<number>>();
  const pooled = new Map<string, ThemeFont>();

  const addPooled = (font: ThemeFont, isTheme: boolean): void => {
    const known = pooled.get(font.family);
    pooled.set(font.family, {
      ...known,
      ...font,
      opticalSize: known?.opticalSize ?? font.opticalSize,
      weights: [...new Set([...(known?.weights ?? []), ...font.weights])].sort((a, b) => a - b),
    });
    if (isTheme) {
      const set = themeWeightsByFamily.get(font.family) ?? new Set<number>();
      for (const weight of font.weights) set.add(weight);
      themeWeightsByFamily.set(font.family, set);
    }
  };

  for (const font of [...themes.values()].flat()) addPooled(font, true);
  for (const font of catalog) addPooled(font, false);

  for (const dir of [THEME_FONTS, CATALOG_FONTS]) {
    await Deno.remove(dir, { recursive: true }).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
    await Deno.mkdir(dir, { recursive: true });
  }

  const themeFiles = new Map<string, FontFile>();
  const catalogFiles = new Map<string, FontFile>();
  const themeLicensed = new Set<string>();
  let themeBytes = 0;
  let catalogBytes = 0;

  await Promise.all([...pooled.values()].map(async (font) => {
    const subsets = await latinSubsets(font);
    const themeWeights = themeWeightsByFamily.get(font.family);
    const writtenUrls = new Map<string, { dir: 'themes' | 'catalog'; name: string }>();

    for (const [weight, { url, unicodeRange }] of subsets) {
      if (HOSTED[font.family]) {
        themeFiles.set(`${font.family} ${weight}`, { file: HOSTED[font.family], unicodeRange });
        catalogFiles.set(`${font.family} ${weight}`, { file: HOSTED[font.family], unicodeRange });
        continue;
      }

      let location = writtenUrls.get(url);
      if (!location) {
        const sharingWeights = [...subsets.entries()]
          .filter(([, subset]) => subset.url === url)
          .map(([candidate]) => candidate);
        const usedByTheme = themeWeights !== undefined &&
          sharingWeights.some((candidate) => themeWeights.has(candidate));
        const shared = sharingWeights.length > 1;
        const name = `${slug(font.family)}-${shared ? 'latin' : weight}.woff2`;
        const dir: 'themes' | 'catalog' = usedByTheme ? 'themes' : 'catalog';
        const content = new Uint8Array(await (await get(url)).arrayBuffer());
        if (dir === 'themes') {
          themeBytes += content.byteLength;
          themeLicensed.add(font.family);
          await Deno.writeFile(join(THEME_FONTS, name), content);
        } else {
          catalogBytes += content.byteLength;
          await Deno.writeFile(join(CATALOG_FONTS, name), content);
        }
        location = { dir, name };
        writtenUrls.set(url, location);
      }

      themeFiles.set(`${font.family} ${weight}`, {
        file: location.dir === 'themes' ? location.name : `../catalog/${location.name}`,
        unicodeRange,
      });
      catalogFiles.set(`${font.family} ${weight}`, {
        file: location.dir === 'catalog' ? location.name : `../themes/${location.name}`,
        unicodeRange,
      });
    }
  }));

  for (const [id, fonts] of themes) {
    await Deno.writeTextFile(join(THEME_FONTS, `${id}.css`), themeFaces(fonts, themeFiles));
  }
  for (const entry of catalog) {
    await Deno.writeTextFile(
      join(CATALOG_FONTS, `${entry.id}.css`),
      catalogFaces(entry, catalogFiles),
    );
  }

  await Deno.writeTextFile(join(CATALOG_FONTS, 'names.css'), await fontSamples(catalog));

  const themeLicenses = await licenseFiles([...themeLicensed].sort());
  if (themeLicenses.ofl) {
    await Deno.writeTextFile(join(THEME_FONTS, 'OFL.txt'), themeLicenses.ofl);
  }
  if (themeLicenses.apache) {
    await Deno.writeTextFile(join(THEME_FONTS, 'APACHE-2.0.txt'), themeLicenses.apache);
  }

  // `names.css` holds letters of every font, so every font is in the list.
  const catalogLicenses = await licenseFiles(catalog.map(({ family }) => family).sort());
  if (catalogLicenses.ofl) {
    await Deno.writeTextFile(join(CATALOG_FONTS, 'OFL.txt'), catalogLicenses.ofl);
  }
  if (catalogLicenses.apache) {
    await Deno.writeTextFile(join(CATALOG_FONTS, 'APACHE-2.0.txt'), catalogLicenses.apache);
  }

  console.log(
    `Theme fonts: ${pooled.size} families, ${themes.size} themes (${themeBytes} WOFF2 bytes), ${catalog.length} catalog stylesheets (${catalogBytes} new WOFF2 bytes)`,
  );
}

if (import.meta.main) await vendorThemeFonts();
