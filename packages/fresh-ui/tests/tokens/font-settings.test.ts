import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  generateBrandTheme,
  preserveRebuiltTokensCss,
  TEXT_FONT_IDS,
  THEME_FONT_IDS,
  TOKEN_PRESETS,
} from '../../tokens.ts';
import { belongsToTheme } from '../../src/tokens/theme/css-contrast.ts';
import { resolveSegmentedSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { primaryFontFamily, resolveCustomProperty } from '../../src/tokens/theme/font-roles.ts';
import { segmentTokensCss } from '../../src/tokens/theme/generated-blocks.ts';

async function loadPresetCss(id: string): Promise<string> {
  return await Deno.readTextFile(
    new URL(`../../registry/theme/presets/${id}.css`, import.meta.url),
  );
}

const FONT_ROLES = [
  '--ns-font-sans',
  '--ns-font-heading',
  '--ns-font-kpi',
  '--ns-font-label',
  '--ns-font-eyebrow',
  '--ns-font-data',
  '--ns-font-number',
  '--ns-font-mono',
] as const;

/** The roles of a stylesheet. Both schemes have the same fonts, so the light ones stand for both. */
function resolveProps(css: string, preset: string): Readonly<Record<string, string>> {
  const { light, dark, violation } = resolveSegmentedSchemeTokens(segmentTokensCss(css), preset);
  assertEquals(violation, undefined, `${preset}: ${violation?.reason}`);
  for (const role of [...FONT_ROLES, '--ns-studio-font-eyebrow']) {
    assertEquals(
      familyOf(light.customProps, role),
      familyOf(dark.customProps, role),
      `${preset} ${role}`,
    );
  }
  return light.customProps;
}

const addressOf = (family: string, weights: string): string =>
  `https://fonts.googleapis.com/css2?family=${family}:wght@${weights}&display=swap`;
const LOADED = '300;400;500;600;700;800';

function familyOf(props: Readonly<Record<string, string>>, prop: string): string | undefined {
  return primaryFontFamily(resolveCustomProperty(prop, props));
}

Deno.test('all 24 themes x each font setting change only the intended roles', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const baseCss = await loadPresetCss(id);
    const before = resolveProps(baseCss, id);
    const bodyFamily = familyOf(before, '--ns-font-sans');
    const headingFamily = familyOf(before, '--ns-font-heading');
    const kpiFamily = familyOf(before, '--ns-font-kpi');
    const numberFamily = familyOf(before, '--ns-font-number') ?? familyOf(before, '--ns-font-data');

    // 1. body: pick a family guaranteed not to equal the theme's own body family
    const bodyChoice = bodyFamily === 'Outfit' ? 'raleway' : 'outfit';
    const bodyExpectedFamily = bodyChoice === 'outfit' ? 'Outfit' : 'Raleway';
    const bodyResult = generateBrandTheme({ existingCss: baseCss, preset: id, body: bodyChoice });
    assertEquals(bodyResult.contrast.failures, [], `${id} body contrast`);
    assertEquals(bodyResult.body, bodyChoice);
    assert(Array.isArray(bodyResult.fontImports) && bodyResult.fontImports.length > 0);
    const afterBody = resolveProps(bodyResult.css, id);
    for (const role of FONT_ROLES) {
      if (role === '--ns-font-mono') {
        assertEquals(familyOf(afterBody, role), familyOf(before, role), `${id} body keeps mono`);
        continue;
      }
      if (!(role in before)) {
        assertEquals(role in afterBody, false, `${id} body does not invent ${role}`);
        continue;
      }
      const shouldChange = role === '--ns-font-sans' || familyOf(before, role) === bodyFamily;
      assertEquals(
        familyOf(afterBody, role),
        shouldChange ? bodyExpectedFamily : familyOf(before, role),
        `${id} body -> ${role}`,
      );
    }

    // 2. heading: --ns-font-heading, and --ns-font-kpi only when kpi has the heading family today
    const headingChoice = headingFamily === 'Playfair Display' ? 'lora' : 'playfair-display';
    const headingExpectedFamily = headingChoice === 'lora' ? 'Lora' : 'Playfair Display';
    const headingResult = generateBrandTheme({
      existingCss: baseCss,
      preset: id,
      heading: headingChoice,
    });
    assertEquals(headingResult.contrast.failures, [], `${id} heading contrast`);
    assertEquals(headingResult.heading, headingChoice);
    const afterHeading = resolveProps(headingResult.css, id);
    for (const role of FONT_ROLES) {
      const shouldChange = role === '--ns-font-heading' ||
        (role === '--ns-font-kpi' && kpiFamily === headingFamily);
      assertEquals(
        familyOf(afterHeading, role),
        shouldChange ? headingExpectedFamily : familyOf(before, role),
        `${id} heading -> ${role}`,
      );
    }

    // 3. label-font: --ns-font-label and --ns-font-eyebrow only
    const labelChoice = familyOf(before, '--ns-font-label') === 'Oxanium'
      ? 'public-sans'
      : 'oxanium';
    const labelExpectedFamily = labelChoice === 'oxanium' ? 'Oxanium' : 'Public Sans';
    const labelResult = generateBrandTheme({
      existingCss: baseCss,
      preset: id,
      labelFont: labelChoice,
    });
    assertEquals(labelResult.contrast.failures, [], `${id} label-font contrast`);
    assertEquals(labelResult.labelFont, labelChoice);
    const afterLabel = resolveProps(labelResult.css, id);
    for (const role of FONT_ROLES) {
      const shouldChange = role === '--ns-font-label' || role === '--ns-font-eyebrow';
      assertEquals(
        familyOf(afterLabel, role),
        shouldChange ? labelExpectedFamily : familyOf(before, role),
        `${id} label-font -> ${role}`,
      );
    }

    // 4. number-font: --ns-font-data, --ns-font-number, and --ns-font-kpi only when KPI uses number family
    const numberChoice = numberFamily === 'DM Mono' ? 'jetbrains-mono' : 'dm-mono';
    const numberExpectedFamily = numberChoice === 'dm-mono' ? 'DM Mono' : 'JetBrains Mono';
    const numberResult = generateBrandTheme({
      existingCss: baseCss,
      preset: id,
      numberFont: numberChoice,
    });
    assertEquals(numberResult.contrast.failures, [], `${id} number-font contrast`);
    assertEquals(numberResult.numberFont, numberChoice);
    const afterNumber = resolveProps(numberResult.css, id);
    for (const role of FONT_ROLES) {
      const shouldChange = role === '--ns-font-data' || role === '--ns-font-number' ||
        (role === '--ns-font-kpi' && kpiFamily === numberFamily && kpiFamily !== headingFamily);
      assertEquals(
        familyOf(afterNumber, role),
        shouldChange ? numberExpectedFamily : familyOf(before, role),
        `${id} number-font -> ${role}`,
      );
    }
  }
});

Deno.test('weight roles clamp to the closest available weight of the font', async () => {
  // Instrument Serif has only weight 400; studio-cloud asks for 700 and 800 on headings & KPIs.
  const cloudCss = await loadPresetCss('studio-cloud');
  const cloudSerif = generateBrandTheme({
    existingCss: cloudCss,
    preset: 'studio-cloud',
    heading: 'instrument-serif',
  });
  const cloudProps = resolveProps(cloudSerif.css, 'studio-cloud');
  assertEquals(cloudProps['--ns-weight-display'], '400');
  assertEquals(cloudProps['--ns-weight-heading'], '400');
  assertEquals(cloudProps['--ns-weight-title'], '400');
  assertEquals(cloudProps['--ns-weight-kpi'], '400');
  assertEquals(cloudProps['--ns-weight-kpi-sm'], '400');
  // Body weights stay intact.
  assertEquals(cloudProps['--ns-weight-strong'], '600');
  assertEquals(cloudSerif.fontImports, [
    addressOf('Figtree', LOADED),
    addressOf('Geist+Mono', LOADED),
    addressOf('Instrument+Serif', '400'),
  ]);

  // studio-atelier asks for weight 300 on headings; Instrument Serif clamps up to 400.
  const atelierCss = await loadPresetCss('studio-atelier');
  const atelierSerif = generateBrandTheme({
    existingCss: atelierCss,
    preset: 'studio-atelier',
    heading: 'instrument-serif',
  });
  const atelierProps = resolveProps(atelierSerif.css, 'studio-atelier');
  assertEquals(atelierProps['--ns-weight-display'], '400');
  assertEquals(atelierProps['--ns-weight-heading'], '400');
  assertEquals(atelierProps['--ns-weight-title'], '400');
  assertEquals(atelierProps['--ns-weight-kpi'], '400');

  // Space Mono has [400, 700]; ns-one asks for 600 (headings -> 700) and 500 (kpi -> 400).
  const nsOneCss = await loadPresetCss('ns-one');
  const nsOneSpace = generateBrandTheme({
    existingCss: nsOneCss,
    preset: 'ns-one',
    heading: 'space-mono',
  });
  const nsOneProps = resolveProps(nsOneSpace.css, 'ns-one');
  assertEquals(nsOneProps['--ns-weight-display'], '700');
  assertEquals(nsOneProps['--ns-weight-heading'], '700');
  assertEquals(nsOneProps['--ns-weight-title'], '700');
  assertEquals(nsOneProps['--ns-weight-kpi'], '400');
  assertEquals(nsOneSpace.fontImports, [
    addressOf('DM+Mono', '300;400;500'),
    addressOf(
      'DM+Sans',
      '9..40,300;9..40,400;9..40,500;9..40,600;9..40,700;9..40,800',
    ).replace(':wght', ':opsz,wght'),
    addressOf('Space+Mono', '400;700'),
  ]);

  // Fragment Mono ([400]) on studio-playful label-font clamps label & eyebrow weights from 700 -> 400.
  const playfulCss = await loadPresetCss('studio-playful');
  const playfulLabel = generateBrandTheme({
    existingCss: playfulCss,
    preset: 'studio-playful',
    labelFont: 'fragment-mono',
  });
  const playfulProps = resolveProps(playfulLabel.css, 'studio-playful');
  assertEquals(playfulProps['--ns-weight-label'], '400');
  assertEquals(playfulProps['--ns-weight-eyebrow'], '400');
  assertEquals(playfulProps['--ns-studio-weight-eyebrow'], '400');

  // Fragment Mono ([400]) on studio-ledger number-font clamps kpi weights from 500 -> 400.
  const ledgerCss = await loadPresetCss('studio-ledger');
  const ledgerNumber = generateBrandTheme({
    existingCss: ledgerCss,
    preset: 'studio-ledger',
    numberFont: 'fragment-mono',
  });
  const ledgerProps = resolveProps(ledgerNumber.css, 'studio-ledger');
  assertEquals(ledgerProps['--ns-weight-kpi'], '400');
  assertEquals(ledgerProps['--ns-weight-kpi-sm'], '400');
});

Deno.test('fontImports has every font in use with the weights that components ask for', async () => {
  for (const { id, language } of TOKEN_PRESETS) {
    const { css, fontImports } = generateBrandTheme({
      existingCss: await loadPresetCss(id),
      preset: id,
      heading: 'newsreader',
    });
    const props = resolveProps(css, id);
    const used = Object.keys(props)
      .filter((name) => /^--ns-([\w-]+-)?font-/.test(name))
      .filter((name) => belongsToTheme(name.slice(5), 'light', language))
      .flatMap((name) => familyOf(props, name) ?? []);
    assertEquals(
      fontImports?.map((address) => new URL(address).searchParams.get('family')!.split(':')[0]),
      [...new Set(used)].filter((family) => !/^(none|\d)/.test(family)).sort(),
      id,
    );
    assert(fontImports?.includes(addressOf('Newsreader', LOADED)), id);
  }

  // A replaced family is not loaded, and a theme without an own font names no address.
  const existingCss = await loadPresetCss('studio-cloud');
  const preset = 'studio-cloud';
  const own = { body: 'inter', heading: 'newsreader', numberFont: 'geist-mono' };
  assertEquals(generateBrandTheme({ existingCss, preset, ...own }).fontImports, [
    addressOf('Geist+Mono', LOADED),
    addressOf('Inter', LOADED),
    addressOf('Newsreader', LOADED),
  ]);
  const colorOnly = generateBrandTheme({ existingCss, preset, primary: '#0f7a5a' });
  assertEquals(colorOnly.fontImports, undefined);
  assertEquals(generateBrandTheme({ existingCss, preset, font: 'Inter' }).fontImports, undefined);
});

Deno.test('a new build of the tokens gives the addresses of the own fonts again', async () => {
  const theme = await loadPresetCss('studio-cloud');
  const own = { existingCss: theme, preset: 'studio-cloud' };
  const fonts = generateBrandTheme({ ...own, heading: 'lora' });
  const rebuilt = preserveRebuiltTokensCss(fonts.css, theme);
  assertEquals(rebuilt.css, fonts.css);
  assertEquals(rebuilt.fontImports, fonts.fontImports);
  const color = generateBrandTheme({ ...own, primary: '#0f7a5a' });
  assertEquals(preserveRebuiltTokensCss(color.css, theme).fontImports, undefined);
});

Deno.test('a font without a bold weight is no font for the text', async () => {
  const existingCss = await loadPresetCss('studio-cloud');
  for (const id of ['dm-mono', 'fragment-mono', 'instrument-serif']) {
    assert(!TEXT_FONT_IDS.includes(id), id);
    assertThrows(
      () => generateBrandTheme({ existingCss, preset: 'studio-cloud', body: id }),
      Error,
      `Invalid --body "${id}"`,
    );
    // For the other roles it counts, and no browser makes a bold weight of its own for it.
    const { css } = generateBrandTheme({ existingCss, preset: 'studio-cloud', heading: id });
    assertEquals(resolveProps(css, 'studio-cloud')['--ns-font-synthesis-weight'], 'none');
  }
});

Deno.test('font settings are idempotent, preserve CRLF, support reset, and reject conflicts', async () => {
  const cloudCss = await loadPresetCss('studio-cloud');
  const first = generateBrandTheme({
    existingCss: cloudCss,
    preset: 'studio-cloud',
    primary: '#0f7a5a',
    gray: 'sand',
    body: 'figtree',
    heading: 'newsreader',
    labelFont: 'ibm-plex-mono',
    numberFont: 'geist-mono',
  });
  const second = generateBrandTheme({
    existingCss: first.css,
    preset: 'studio-cloud',
    primary: '#0f7a5a',
    gray: 'sand',
    body: 'figtree',
    heading: 'newsreader',
    labelFont: 'ibm-plex-mono',
    numberFont: 'geist-mono',
  });
  assertEquals(second.css, first.css);
  assertEquals(second.fontImports, first.fontImports);

  // CRLF preservation
  const crlfCss = cloudCss.replaceAll('\n', '\r\n');
  const crlfResult = generateBrandTheme({
    existingCss: crlfCss,
    preset: 'studio-cloud',
    body: 'inter',
    heading: 'newsreader',
  });
  assert(crlfResult.css.includes('\r\n'));
  assert(!/(?<!\r)\n/.test(crlfResult.css), 'Must not mix bare LF into CRLF stylesheet');

  // Reset (empty settings) returns original CSS byte-for-byte without fontImports
  const reset = generateBrandTheme({ existingCss: first.css, preset: 'studio-cloud' });
  assertEquals(reset.css, cloudCss);
  assertEquals(reset.fontImports, undefined);

  // --font and --body together is a clear error
  assertThrows(
    () =>
      generateBrandTheme({
        existingCss: cloudCss,
        preset: 'studio-cloud',
        font: 'Plus Jakarta Sans',
        body: 'figtree',
      }),
    Error,
    'not both',
  );

  // Unknown font ids report the full catalog list
  for (
    const [key, flag] of [
      ['body', '--body'],
      ['heading', '--heading'],
      ['labelFont', '--label-font'],
      ['numberFont', '--number-font'],
    ] as const
  ) {
    assertThrows(
      () => generateBrandTheme({ existingCss: cloudCss, preset: 'studio-cloud', [key]: 'nope' }),
      Error,
      `Invalid ${flag} "nope": expected one of ${
        (key === 'body' ? TEXT_FONT_IDS : THEME_FONT_IDS).join(', ')
      }.`,
    );
  }
});
