import { assert, assertEquals } from '@std/assert';
import { FONT_CATALOG, TOKEN_PRESETS } from '@netscript/fresh-ui/token-config';
import {
  CATALOG_FONTS,
  catalogPreviewFonts,
  fontCopyrights,
  sampleText,
  THEME_FONTS,
  themeFonts,
} from './theme-fonts.ts';

Deno.test('copyright notices retain escaped font names and the rest of the notice', () => {
  const metadata = String.raw`copyright: "Copyright A, with Reserved Font Name \"Lora\"."
copyright: "Copyright B"`;
  assertEquals(fontCopyrights(metadata), [
    'Copyright A, with Reserved Font Name "Lora".',
    'Copyright B',
  ]);
});

async function readNotices(dir: string): Promise<Set<string>> {
  const notices = new Set<string>();
  for (const name of ['OFL.txt', 'APACHE-2.0.txt']) {
    let text: string;
    try {
      text = await Deno.readTextFile(`${dir}/${name}`);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }
    assert(!/\\\s*$/m.test(text), `${dir}/${name} has a truncated copyright notice`);
    for (const [, family] of text.matchAll(/^(.+)\nCopyright /gm)) {
      notices.add(family);
    }
  }
  return notices;
}

Deno.test('every theme and every catalog font has its local preview stylesheet, WOFF2 files, and license notice', async () => {
  const themes = await themeFonts();
  assertEquals([...themes.keys()].sort(), TOKEN_PRESETS.map((preset) => preset.id).sort());
  const themeNotices = await readNotices(THEME_FONTS);

  for (const [id, fonts] of themes) {
    const css = await Deno.readTextFile(`${THEME_FONTS}/${id}.css`);
    const hosted = [...css.matchAll(
      /font-family: '([^']+)';[^}]*?font-weight: (\d+);[^}]*?url\(([^)]+)\)/g,
    )];
    assertEquals(
      hosted.map(([, family, weight]) => `${family} ${weight}`).sort(),
      fonts.flatMap(({ family, weights }) => weights.map((weight) => `${family} ${weight}`)).sort(),
      `theme ${id}`,
    );
    for (const [, family, , file] of hosted) {
      assert(!/^(?:https?:)?\/\//.test(file), `theme ${id} ${family} is a local file`);
      assert((await Deno.stat(`${THEME_FONTS}/${file}`)).isFile, `theme ${id} ${file}`);
      if (!file.startsWith('../')) assert(themeNotices.has(family), `${family} license notice`);
    }
  }

  const catalog = catalogPreviewFonts();
  assertEquals(catalog.map(({ id }) => id), FONT_CATALOG.map(({ id }) => id));
  const catalogNotices = await readNotices(CATALOG_FONTS);

  for (const entry of catalog) {
    const css = await Deno.readTextFile(`${CATALOG_FONTS}/${entry.id}.css`);
    const hosted = [...css.matchAll(
      /font-family: '([^']+)';[^}]*?font-weight: (\d+(?: \d+)?);[^}]*?url\(([^)]+)\)/g,
    )];
    // Every weight that an app loads has exactly one file, and no file promises another weight.
    const ranges = hosted.map(([, , weight]) => weight.split(' ').map(Number));
    assertEquals(
      entry.weights.map((weight) =>
        ranges.filter(([from, to = from]) => from <= weight && weight <= to).length
      ),
      entry.weights.map(() => 1),
      `catalog ${entry.id}`,
    );
    assert(ranges.flat().every((weight) => entry.weights.includes(weight)), entry.id);
    assert(catalogNotices.has(entry.family), `${entry.family} license notice`);
    for (const [, family, , file] of hosted) {
      assert(!/^(?:https?:)?\/\//.test(file), `catalog ${entry.id} ${family} is a local file`);
      assert((await Deno.stat(`${CATALOG_FONTS}/${file}`)).isFile, `catalog ${entry.id} ${file}`);
      if (file.startsWith('../themes/')) {
        assert(themeNotices.has(family), `shared theme ${family} license notice`);
      }
    }
  }
});

Deno.test('every catalog font requests the letters of its name and has an embedded sample', async () => {
  const css = await Deno.readTextFile(`${CATALOG_FONTS}/names.css`);
  for (const { id, family } of FONT_CATALOG) {
    assert(css.includes(`@font-face { font-family: 'Sample ${family}'; src: url(data:font/woff2;`));
    assert(css.includes(`[data-font='${id}'] { font-family: 'Sample ${family}'`), id);
    for (const letter of family) assert(sampleText(family).includes(letter), `${family} ${letter}`);
  }
  assert(css.length < 160_000, `${css.length}`);
});
