/**
 * The reader's colors in the builder: reading a field, the color of each part and the contrast of
 * every pair. This module loads with the first own color or with the list of pairs, together with
 * the theme function, so a visit without them does not pay for it.
 */
import { brandAreaBackground } from '../../../packages/fresh-ui/src/tokens/theme/area-colors.ts';
import { parseBrandColor } from '../../../packages/fresh-ui/src/tokens/theme/brand-inputs.ts';
import { hexOf } from '../../../packages/fresh-ui/src/tokens/theme/color-math.ts';
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  type BrandOutcome,
  type BrandPart,
  brandTheme,
  colorPairs,
  pairName,
  pairTokens,
  ratioText,
} from './brand.ts';
export { readColor } from './brand.ts';

const create = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  className = '',
): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { textContent: text, className });

// Read the same opaque colors as the contrast check, including a darkened brand background.
export function showSamples(
  root: HTMLElement,
  { pairs, light, dark, settings }: BrandOutcome,
  scheme: 'light' | 'dark',
): void {
  const page = (mode: 'light' | 'dark') =>
    pairs.find((pair) => !pair.area && pair.scheme === mode && pair.backgroundRole === 'bg')
      ?.background;
  const primary = scheme === 'dark' ? dark : light;
  const brand =
    pairs.find((pair) =>
      pair.area && pair.scheme === scheme && pair.backgroundRole === 'bg' &&
      settings[pair.area] === 'brand'
    )?.background ?? (primary && hexOf(brandAreaBackground(parseBrandColor(primary), scheme)));
  const lightPage = page('light');
  const darkPage = page('dark');
  for (const part of root.querySelectorAll<HTMLElement>('[data-area-colors], [data-area-chip]')) {
    if (lightPage) part.style.setProperty('--sw-l-bg', lightPage);
    if (darkPage) part.style.setProperty('--sw-d-bg', darkPage);
    if (brand) part.style.setProperty('--area-brand', brand);
  }
}

const NAMES: Readonly<Record<string, string>> = { '#ffffff': 'white', '#000000': 'black' };

function partRow({ label, color, ratio: contrast, adjusted }: BrandPart): HTMLElement {
  const row = create('div');
  const value = create('dd');
  const chip = create('span', '', 'ns-chip');
  chip.style.setProperty('--chip', color);
  value.append(
    chip,
    create('span', NAMES[color] ?? color),
    ' ',
    create('span', contrast ? ratioText(contrast) : ''),
    ' ',
    create('span', adjusted ? 'adjusted' : label === 'Buttons' ? 'your color' : ''),
  );
  row.append(create('dt', label), value);
  return row;
}

/**
 * Apply the settings to a theme and show the color of each part. Returns the stylesheet for the
 * preview, which is empty without a valid setting, and the settings for the theme code. `isCurrent`
 * turns false when a newer change replaced this one.
 */
export async function showColors(
  root: HTMLElement,
  theme: string,
  settings: ThemeSettings,
  isCurrent: () => boolean,
): Promise<BrandOutcome> {
  const q = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const show = (outcome?: BrandOutcome): void => {
    for (const scheme of ['light', 'dark'] as const) {
      q(`[data-color-parts="${scheme}"]`).replaceChildren(
        ...(outcome?.parts[scheme] ?? []).map(partRow),
      );
    }
    for (const field of ['primary', 'primary-dark'] as const) {
      const mode = field === 'primary' ? 'light' : 'dark';
      const affected = outcome?.similarErrors?.includes(mode) ||
        (field === 'primary' && !settings['primary-dark'] &&
          outcome?.similarErrors?.includes('dark'));
      const note = q<HTMLElement>(`[data-errors-close="${field}"]`);
      note.hidden = !affected;
      note.querySelector('span')!.textContent = affected ? outcome?.errorWarning ?? '' : '';
      note.querySelector('button')!.hidden = !outcome?.suggestedErrors;
    }
    if (outcome?.message) {
      const name = settings.primary && !outcome.message.includes('--primary-dark')
        ? 'primary'
        : 'primary-dark';
      q(`[data-color-message="${name}"]`).textContent = outcome.message;
      q(`[data-color-field="${name}"]`).setAttribute('aria-invalid', 'true');
    }
  };
  let outcome: BrandOutcome | undefined;
  try {
    return outcome = await brandTheme(theme, settings);
  } finally {
    // A theme that does not load leaves no colors of the previous theme behind.
    if (isCurrent()) show(outcome);
  }
}

/** List the contrast of every pair of colors in one mode. */
export function showPairs(
  body: HTMLElement,
  outcome: BrandOutcome,
  scheme: 'light' | 'dark',
): void {
  const table = create('table', '', 'ns-pair-table');
  const head = table.createTHead().insertRow();
  for (const title of ['Sample', 'Colors', 'Contrast', 'Needed']) {
    head.appendChild(create('th', title)).scope = 'col';
  }
  head.cells[0].replaceChildren(create('span', 'Sample', 'ns-sr-only'));
  const rows = table.createTBody();
  const count = outcome.pairs.filter((pair) => pair.scheme === scheme).length;
  for (const pair of colorPairs(outcome.pairs, scheme)) {
    const row = rows.insertRow();
    const sample = create('span', 'Aa', 'ns-sample');
    sample.style.setProperty('--sample', pair.foreground);
    sample.style.setProperty('--sample-bg', pair.background);
    row.insertCell().append(sample);
    const roles = row.insertCell();
    // A row opens the names of the tokens, for a reader who looks one up in the stylesheet.
    const more = roles.appendChild(create('details'));
    const name = pairName(pair);
    more.append(
      create('summary', pair.others.length ? `${name} and ${pair.others.length} more` : name),
      ...[pair, ...pair.others].map((one) => create('code', pairTokens(one))),
    );
    if (pair.reason) more.append(create('p', pair.reason));
    const measured = row.insertCell();
    measured.textContent = pair.passed
      ? ratioText(pair.ratio)
      : `${ratioText(pair.ratio)}, too low`;
    if (!pair.passed) measured.dataset.state = 'error';
    row.insertCell().textContent = ratioText(pair.minimum);
  }
  body.replaceChildren(
    create(
      'p',
      `WCAG AA asks for 4.5:1 for text, and 3:1 for the borders of fields and the focus ring. The list shows the ${count} pairs of ${scheme} mode. Pairs with the same colors share a row.`,
      'ns-hint',
    ),
    table,
  );
}
