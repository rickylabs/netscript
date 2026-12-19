/**
 * The result of the reader's colors in the builder panel: corrected shades, swatches, label and
 * the `ui:theme` command. This module loads with the first color, together with the theme
 * function, so a visit without a custom color does not pay for it.
 */
import { type BrandColors, type BrandOutcome, brandTheme } from './brand.ts';

const NO_OUTCOME: BrandOutcome = { css: '', message: '', shades: [] };

/**
 * Apply the colors to a theme and show the result. Returns the stylesheet for the preview, which
 * is empty without a valid color. `isCurrent` turns false when a newer change replaced this one.
 */
export async function showColors(
  root: HTMLElement,
  theme: string,
  colors: BrandColors,
  isCurrent: () => boolean,
): Promise<string> {
  let outcome = NO_OUTCOME;
  try {
    if (colors.primary || colors.primaryDark) outcome = await brandTheme(theme, colors);
  } finally {
    // A theme that does not load leaves no shades or command of the previous theme behind.
    if (isCurrent()) render(root, theme, colors, outcome);
  }
  return outcome.css;
}

function render(
  root: HTMLElement,
  theme: string,
  colors: BrandColors,
  outcome: BrandOutcome,
): void {
  const q = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const { css, message, shades, light, dark, invalid } = outcome;
  const own = q<HTMLInputElement>(`input[name="theme"][value="${CSS.escape(theme)}"]`).dataset;
  for (const [key, color] of [['primary', light], ['primaryDark', dark]] as const) {
    // A swatch shows the color that buttons really have, also when it is the color of the theme.
    q<HTMLInputElement>(`[data-brand-swatch="${key}"]`).value = color ?? own[key]!;
    const field = q(`[data-brand-color="${key}"]`);
    field.setAttribute('aria-invalid', String(invalid === key));
    field.setAttribute(
      'aria-describedby',
      (invalid === key ? 'ns-brand-message ' : '') + 'ns-brand-hint',
    );
  }
  q('[data-brand-message]').textContent = message;
  q('[data-brand-shades]').replaceChildren(...shades.map(({ label, color }) => {
    const item = document.createElement('li');
    const chip = item.appendChild(document.createElement('span'));
    chip.className = 'ns-brand__chip';
    chip.style.background = color;
    // The space keeps the two apart for a screen reader and in copied text.
    item.append(label + ' ', Object.assign(document.createElement('code'), { textContent: color }));
    return item;
  }));
  q<HTMLElement>('[data-brand-note]').hidden = !shades.length;
  q<HTMLElement>('[data-brand-command]').hidden = !css;
  const { primary, primaryDark } = css ? colors : { primary: '', primaryDark: '' };
  const label = primaryDark ? `${primary || 'Theme'} / ${primaryDark}` : primary;
  for (const node of root.querySelectorAll('[data-current="brand"]')) {
    node.textContent = label || 'From the theme';
  }
  const command = q('[data-preset-command="ui:theme"]');
  command.textContent = command.textContent!.replace(
    /ui:theme.*$/,
    () =>
      'ui:theme' + (primary && ` --primary "${primary}"`) +
      (primaryDark && ` --primary-dark "${primaryDark}"`),
  );
}
