/**
 * The result of the reader's colors in the builder: the color of each part and the contrast of
 * every pair. This module loads with the first own color or with the list of pairs, together with
 * the theme function, so a visit without them does not pay for it.
 */
import {
  type BrandColors,
  type BrandOutcome,
  type BrandPart,
  brandTheme,
  colorPairs,
} from './brand.ts';

const create = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  className = '',
): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { textContent: text, className });

const ratio = (value: number): string => `${value.toFixed(1)}:1`;
const NAMES: Readonly<Record<string, string>> = { '#ffffff': 'white', '#000000': 'black' };

function partRow({ label, color, ratio: contrast, adjusted }: BrandPart): HTMLElement {
  const row = create('div');
  const value = create('dd');
  const chip = value.appendChild(create('span', '', 'ns-chip'));
  chip.style.setProperty('--chip', color);
  value.append(
    [
      NAMES[color] ?? color,
      contrast ? ratio(contrast) : '',
      adjusted ? 'close shade' : label === 'Buttons' ? 'your color' : '',
    ].filter(Boolean).join(', '),
  );
  row.append(create('dt', label), value);
  return row;
}

/**
 * Apply the colors to a theme and show the color of each part. Returns the stylesheet for the
 * preview, which is empty without a valid color, and the settings for the theme code. `isCurrent`
 * turns false when a newer change replaced this one.
 */
export async function showColors(
  root: HTMLElement,
  theme: string,
  colors: BrandColors,
  isCurrent: () => boolean,
): Promise<BrandOutcome> {
  const q = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const show = (outcome?: BrandOutcome): void => {
    for (const scheme of ['light', 'dark'] as const) {
      q(`[data-color-parts="${scheme}"]`).replaceChildren(
        ...(outcome?.parts[scheme] ?? []).map(partRow),
      );
    }
    for (const [key, name] of [['primary', 'primary'], ['primaryDark', 'primary-dark']] as const) {
      const invalid = outcome?.invalid === key;
      q(`[data-color-field="${name}"]`).setAttribute('aria-invalid', String(invalid));
      // A message about the two colors together belongs to the first field.
      const own = invalid || (!outcome?.invalid && key === 'primary');
      q(`[data-color-message="${name}"]`).textContent = own ? outcome?.message ?? '' : '';
    }
  };
  let outcome: BrandOutcome | undefined;
  try {
    return outcome = await brandTheme(theme, colors);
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
  const passed = outcome.pairs.filter((pair) => pair.passed).length;
  const table = create('table', '', 'ns-pair-table');
  const head = table.createTHead().insertRow();
  for (const title of ['Sample', 'Roles', 'Contrast', 'Minimum']) {
    head.appendChild(create('th', title)).scope = 'col';
  }
  const rows = table.createTBody();
  for (const pair of colorPairs(outcome.pairs, scheme)) {
    const row = rows.insertRow();
    const sample = create('span', 'Aa', 'ns-sample');
    sample.style.setProperty('--sample', pair.foreground);
    sample.style.setProperty('--sample-bg', pair.background);
    row.insertCell().append(sample);
    const roles = row.insertCell();
    roles.append(create('code', `${pair.foregroundRole} on ${pair.backgroundRole}`));
    if (pair.others.length) {
      const more = create('details');
      more.append(
        create('summary', `and ${pair.others.length} more`),
        ...pair.others.map((name) => create('code', name.replace('/', ' on '))),
      );
      roles.append(more);
    }
    row.insertCell().textContent = ratio(pair.ratio);
    row.insertCell().textContent = ratio(pair.minimum);
  }
  body.replaceChildren(
    create(
      'p',
      `${passed} of ${outcome.pairs.length} pairs reach the minimum of WCAG AA, in light and dark mode: 4.5:1 for text, 3:1 for the borders of fields and for the focus ring. The list shows ${scheme} mode.`,
      'ns-hint',
    ),
    table,
  );
}
