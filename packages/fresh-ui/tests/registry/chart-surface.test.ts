import { assertEquals, assertStringIncludes } from '@std/assert';

const REGISTRY = new URL('../../registry/', import.meta.url);
/** A theme with or without a flavor, one of its two schemes, and its rules. */
const BLOCK =
  /^(\[data-theme='[\w-]+'\](?:\[data-flavor='\w+'\]|:not\(\[data-flavor\]\))?)(?:\[data-scheme='dark'\]|:not\(\[data-scheme='dark'\]\)) \{(.*?)^\}/gms;

/** The selector of a preset, and the colors of its cards in light and in dark. */
async function cardsOf(preset: URL): Promise<{ themes: string[]; colors: string[] }> {
  const blocks = [...(await Deno.readTextFile(preset)).matchAll(BLOCK)];
  return {
    themes: [...new Set(blocks.map(([, theme]) => theme))],
    colors: blocks.flatMap(([, , rules]) => /--ns-card-bg: (#[\da-f]+);/.exec(rules)?.[1] ?? []),
  };
}

Deno.test('a chart paints a solid ground behind its labels in every theme', async () => {
  const presets = new URL('theme/presets/', REGISTRY);
  const seeThrough: string[] = [];
  for await (const { name } of Deno.readDir(presets)) {
    // The cards of these two themes are solid. Their color is a variable.
    if (!name.endsWith('.css') || ['ns-one.css', 'netscript.css'].includes(name)) continue;
    const { themes, colors } = await cardsOf(new URL(name, presets));
    assertEquals([themes.length, colors.length], [1, 2], name);
    if (colors.some((color) => color.length === 9 && !color.endsWith('ff'))) {
      seeThrough.push(...themes);
    }
  }
  // Studio Utility has no flavor in an app and one in the theme builder.
  assertEquals(seeThrough.sort(), [
    "[data-theme='filigrane']",
    "[data-theme='fluent']",
    "[data-theme='fluent-2-web']",
    "[data-theme='studio']:not([data-flavor])",
    "[data-theme='studio'][data-flavor='atelier']",
  ]);
  const shared = await Deno.readTextFile(new URL('components/ui/card.css', REGISTRY));
  assertStringIncludes(
    shared,
    `:root:where([data-theme='filigrane'], [data-theme='fluent-2-web'], [data-theme='studio']:where(:not([data-flavor]), [data-flavor='utility'], [data-flavor='atelier'])) .ns-card {
  --ns-chart-surface: var(--ns-bg);`,
  );
  const fluent = await Deno.readTextFile(new URL('styles/fluent/card.css', REGISTRY));
  assertStringIncludes(fluent, `.ns-card {\n  --ns-chart-surface: color-mix(`);
});
