import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  catalogFontImportUrl,
  closestFontWeight,
  findCatalogFont,
  findCatalogFontByFamily,
  FONT_CATALOG,
  FONT_KINDS,
  formatCatalogFontStack,
  THEME_FONT_IDS,
} from '../../token-config.ts';

const SHADCN_CREATE_FAMILIES = [
  'Geist',
  'Inter',
  'Noto Sans',
  'Nunito Sans',
  'Figtree',
  'Roboto',
  'Raleway',
  'DM Sans',
  'Public Sans',
  'Outfit',
  'Oxanium',
  'Manrope',
  'Space Grotesk',
  'Montserrat',
  'IBM Plex Sans',
  'Source Sans 3',
  'Instrument Sans',
  'Geist Mono',
  'JetBrains Mono',
  'Noto Serif',
  'Roboto Slab',
  'Merriweather',
  'Lora',
  'Playfair Display',
  'EB Garamond',
  'Instrument Serif',
] as const;

Deno.test('font catalog has unique ids, sorted weights, valid kinds, and well-formed css2 URLs', () => {
  const seenIds = new Set<string>();
  const seenFamilies = new Set<string>();
  assertEquals(THEME_FONT_IDS, FONT_CATALOG.map(({ id }) => id));

  for (const entry of FONT_CATALOG) {
    assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id), `Invalid font id: ${entry.id}`);
    assert(!seenIds.has(entry.id), `Duplicate font id: ${entry.id}`);
    seenIds.add(entry.id);

    const familyKey = entry.family.toLowerCase();
    assert(!seenFamilies.has(familyKey), `Duplicate family: ${entry.family}`);
    seenFamilies.add(familyKey);

    assert(FONT_KINDS.includes(entry.kind), `Unknown kind for ${entry.id}: ${entry.kind}`);
    assert(entry.weights.length > 0, `${entry.id} has no weights`);
    assert(entry.fallback.length > 0, `${entry.id} has no fallback stack`);

    const sorted = [...new Set(entry.weights)].sort((a, b) => a - b);
    assertEquals(entry.weights, sorted, `${entry.id} weights must be unique and sorted`);
    for (const weight of entry.weights) {
      assert(weight >= 100 && weight <= 1000 && weight % 100 === 0, `Invalid weight ${weight}`);
    }

    assertEquals(findCatalogFont(entry.id), entry);
    assertEquals(findCatalogFont(entry.id.toUpperCase()), entry);
    assertEquals(findCatalogFontByFamily(entry.family), entry);
    assertEquals(findCatalogFontByFamily(entry.family.toLowerCase()), entry);

    const stack = formatCatalogFontStack(entry);
    assert(stack.startsWith(`'${entry.family}', `), `Bad stack for ${entry.id}: ${stack}`);

    const url = new URL(catalogFontImportUrl(entry));
    assertEquals(url.origin, 'https://fonts.googleapis.com');
    assertEquals(url.pathname, '/css2');
    assertEquals(url.searchParams.get('display'), 'swap');
    const familyParam = url.searchParams.get('family');
    assert(familyParam !== null, `Missing family param for ${entry.id}`);
    if (entry.opticalSize) {
      assert(
        familyParam.startsWith(`${entry.family}:opsz,wght@`),
        `Expected opsz,wght for ${entry.id}: ${familyParam}`,
      );
      const tuples = familyParam.split('@')[1].split(';');
      assertEquals(
        tuples,
        entry.weights.map((weight) => `${entry.opticalSize},${weight}`),
      );
    } else {
      assertEquals(familyParam, `${entry.family}:wght@${entry.weights.join(';')}`);
    }
  }
});

Deno.test('font catalog holds all 26 shadcn create families and every shipped theme family', async () => {
  for (const family of SHADCN_CREATE_FAMILIES) {
    assert(
      findCatalogFontByFamily(family) !== undefined,
      `Missing shadcn create family in catalog: ${family}`,
    );
  }

  const fontsManifest = JSON.parse(
    await Deno.readTextFile(new URL('../../registry/theme/fonts.json', import.meta.url)),
  ) as { readonly imports: Readonly<Record<string, readonly string[]>> };

  const themeFamilies = new Set<string>();
  for (const urls of Object.values(fontsManifest.imports)) {
    for (const rawUrl of urls) {
      for (const spec of new URL(rawUrl).searchParams.getAll('family')) {
        const [family, axisPart] = spec.split(':');
        themeFamilies.add(family);
        const entry = findCatalogFontByFamily(family);
        assert(entry !== undefined, `Theme family missing from catalog: ${family}`);
        if (axisPart) {
          const tuples = axisPart.split('@')[1].split(';');
          for (const tuple of tuples) {
            const weight = Number(tuple.split(',').at(-1));
            assert(
              entry.weights.includes(weight),
              `Catalog font ${entry.id} missing theme weight ${weight}`,
            );
          }
        }
      }
    }
  }
  assertEquals(themeFamilies.size, 27);
});

Deno.test('closestFontWeight and catalogFontImportUrl handle subsets and errors', () => {
  assertEquals(closestFontWeight(700, [400]), 400);
  assertEquals(closestFontWeight(800, [300, 400, 500]), 500);
  assertEquals(closestFontWeight(600, [400, 700]), 700);
  assertEquals(closestFontWeight(500, [400, 700]), 400);
  assertEquals(closestFontWeight(500, [400, 600]), 400);
  assertEquals(closestFontWeight(300, [400, 500, 600, 700]), 400);
  assertThrows(() => closestFontWeight(400, []), Error, 'empty weight list');

  const dmSans = findCatalogFont('dm-sans')!;
  assertEquals(
    catalogFontImportUrl(dmSans, [700, 400, 400, 500]),
    'https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,700&display=swap',
  );
  const instrumentSerif = findCatalogFont('instrument-serif')!;
  assertEquals(
    catalogFontImportUrl(instrumentSerif, [400]),
    'https://fonts.googleapis.com/css2?family=Instrument+Serif:wght@400&display=swap',
  );
  assertThrows(
    () => catalogFontImportUrl(instrumentSerif, [700]),
    Error,
    'does not support weight 700',
  );
  assertThrows(
    () => catalogFontImportUrl(instrumentSerif, []),
    Error,
    'at least one weight',
  );
});
