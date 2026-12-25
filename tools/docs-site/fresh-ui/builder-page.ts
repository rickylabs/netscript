import { escapeHtml } from '../../../docs/site/_plugins/escape-html.ts';
import {
  findCatalogFont,
  FONT_CATALOG,
  FONT_KINDS,
  type FontKind,
  TEXT_FONT_IDS,
} from '../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import { CHART_QUESTIONS, CHART_SETTINGS } from '../../../packages/charts/src/domain/questions.ts';
import type { ThemeSettingName } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  type ComponentCatalog,
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_SCREEN,
  DEFAULT_STYLE,
  ICON_LIBRARIES,
  PRESET_GROUPS,
  type PresetChoice,
  presetGroup,
  type PresetSwatch,
  SCREENS,
  SCREENS_URL,
} from './catalog.ts';
import {
  AREA_CHOICES,
  BORDER_CHOICES,
  CORNER_CHOICES,
  DENSITY_CHOICES,
  ERROR_CHOICES,
  GRAY_CHOICES,
  GROUND_CHOICES,
  LINE_CHOICES,
  SCHEME_CHOICES,
  SHADOW_CHOICES,
  type SurfaceChoice,
  TINT_CHOICES,
} from './color-choices.ts';
import { BRAND_CHOICES } from './brand-choices.ts';
import { FONT_PAIRS, FONT_SETTINGS, type FontSettingName } from './font-choices.ts';
import { previewAssets, type ReferencePage } from './render.ts';
import {
  FORM_NAMES,
  FORM_RULES,
  type FormName,
} from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { CORNER_SETTINGS, SHAPE_SETTINGS, type ShapeSettingName } from './shape-choices.ts';

const e = escapeHtml;
const code = (value: string): string => `<code>${e(value)}</code>`;

const label = (preset: PresetChoice): string => preset.label ?? preset.id;

/** Short names of the thumbnail colors. The stylesheet reads them as `--sw-<scheme>-<name>`. */
const SWATCH_NAMES: Readonly<Record<keyof PresetSwatch, string>> = {
  bg: 'bg',
  surface: 'sf',
  active: 'na',
  cards: 'k',
  line: 'ln',
  fg: 'fg',
  muted: 'mu',
  border: 'bd',
  primary: 'pr',
  primaryFg: 'pf',
  accent: 'ac',
  error: 'er',
  errors: 'e',
  areaBrand: 'ab',
  chart: 'c',
};

/** Thumbnail colors as inline custom properties; chrome around them uses only theme tokens. */
function swatchVars(
  swatch: PresetChoice['swatch'],
  keys: readonly (keyof PresetSwatch)[],
): string[] {
  if (!swatch) return [];
  return (['light', 'dark'] as const).flatMap((scheme) =>
    keys.flatMap((key) => {
      const name = `--sw-${scheme[0]}-${SWATCH_NAMES[key]}`;
      const value = swatch[scheme][key];
      if (!value) return [];
      return typeof value === 'string'
        ? [`${name}:${value}`]
        : value.map((step, index) => `${name}${index + 1}:${step}`);
    })
  );
}
const styled = (vars: readonly string[]): string =>
  vars.length ? ` style="${e(vars.join(';'))}"` : '';

/** The cards of a thumbnail are four times smaller than the cards of the theme. */
function shapeVars(shape: PresetChoice['shape']): string[] {
  if (!shape) return [];
  const small = (size: string): string => `${Math.min(8, parseFloat(size) / 4)}px`;
  return [
    `--th-r:${small(shape.radius)}`,
    `--th-g:${small(shape.gap)}`,
    `--th-b:${shape.border.join(' ')}`,
    `--th-s:${shape.start}`,
    ...(shape.offset ? [`--th-o:1.5px 1.5px ${shape.offset}`] : []),
  ];
}

const THUMB_KEYS = [
  'bg',
  'surface',
  'active',
  'cards',
  'line',
  'fg',
  'border',
  'primary',
  'areaBrand',
  'errors',
  'chart',
] as const;
const thumb = (preset: PresetChoice): string =>
  `<span class="ns-thumb" aria-hidden="true"${
    styled([...swatchVars(preset.swatch, THUMB_KEYS), ...shapeVars(preset.shape)])
  }><span class="ns-thumb__side"><i></i></span><span class="ns-thumb__main"><span class="ns-thumb__title"></span><span class="ns-thumb__kpis"><i></i><i></i><i></i></span><span class="ns-thumb__chart"><i></i><i></i><i></i><i></i><i></i></span></span></span>`;

const GLYPHS = {
  undo: 'M8 5 4 9l4 4M4 9h16v9H9',
  restore: 'M4 4v5h5M4.6 9a8 8 0 1 1-.5 5',
  redo: 'M16 5l4 4-4 4M20 9H4v9h11',
  shuffle: 'M3 7h4l9 10h5M3 17h4l2.5-2.8M13.5 9.8 16 7h5M18 4l3 3-3 3M18 14l3 3-3 3',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.2 15.2 20 20',
  lock: 'M5 11h14v10H5ZM8 11V7.5a4 4 0 0 1 8 0V11M12 14.5v3',
  unlock: 'M5 11h14v10H5ZM8 11V7.5a4 4 0 0 1 7.6-1.7M12 14.5v3',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  copy: 'M9 9h11v11H9ZM5 15H4V4h11v1',
  link: 'M10 8H4v8h6M14 8h6v8h-6M8 12h8',
  check: 'M20 6 9 17l-5-5',
  plus: 'M12 5v14M5 12h14',
  open: 'M14 4h6v6M20 4 10 14M18 14v6H4V6h6',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 4v6h4V4ZM7 14v6h4v-6Z',
  light:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19',
  dark: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z',
  desktop: 'M3 4h18v12H3ZM8 20h8M12 16v4',
  phone: 'M7 3h10v18H7ZM11 18h2',
  terminal: 'M3 4h18v16H3ZM7 9l3 3-3 3M13 15h4',
  file: 'M6 3h8l4 4v14H6ZM14 3v4h4',
} as const;
const glyph = (name: keyof typeof GLYPHS, className = ''): string =>
  `<svg class="ns-glyph${
    className && ' ' + className
  }" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="${
    GLYPHS[name]
  }"/></svg>`;

/** A group of settings. Its header shows the values while it is closed. */
function group(
  key: string,
  title: string,
  body: string,
  options: { open?: boolean; values?: string; count?: string } = {},
): string {
  return `<details class="ns-group" id="ns-group-${key}" data-group="${key}"${
    options.open ? ' open' : ''
  }><summary><span class="ns-group__title">${title}</span><span class="ns-group__values" data-group-values="${key}">${
    e(options.values ?? '')
  }</span><span class="ns-group__count" data-group-count="${key}">${
    options.count ?? ''
  }</span><span class="ns-chevron" aria-hidden="true"></span></summary><div class="ns-group__body">${body}</div></details>`;
}

const lockButton = (key: string, title: string): string =>
  `<button type="button" class="ns-icon-button ns-lock" data-lock="${key}" data-title="${title}" aria-pressed="false" aria-label="Lock: ${title}" title="${
    key === 'theme'
      ? 'Keep this theme on shuffle'
      : 'Keep this on shuffle and when the theme changes'
  }">${glyph('unlock', 'ns-lock__open')}${glyph('lock', 'ns-lock__closed')}</button>`;

/** The buttons of a setting: back to the value of the theme, and the lock. */
const actions = (key: string, title: string): string =>
  `<span class="ns-set__actions"><button type="button" class="ns-icon-button" data-back="${key}" aria-label="${title}: back to the theme" title="Back to the theme" hidden>${
    glyph('restore')
  }</button>${lockButton(key, title)}</span>`;

/** One setting: a row with its value, which opens its choices. */
function setting(
  key: string,
  title: string,
  current: string,
  body: string,
  options: { words?: string; visual?: string; own?: boolean } = {},
): string {
  return `<div class="ns-set" data-setting="${key}" data-words="${
    e(`${title} ${options.words ?? ''}`)
  }"><details class="ns-row" data-pick="${key}"><summary><span class="ns-row__label">${title}</span><span class="ns-row__value">${
    options.visual ?? ''
  }<span data-current="${key}">${
    e(current)
  }</span></span><span class="ns-chevron" aria-hidden="true"></span></summary><div class="ns-row__body">${body}</div></details>${
    options.own ? actions(key, title) : ''
  }</div>`;
}

const choices = (key: string, legend: string, body: string): string =>
  `<fieldset class="ns-choices"><legend class="ns-sr-only">${legend}</legend><div class="ns-options ns-options--${key}">${body}</div></fieldset>`;

// Lume reads local source files outside the Deno workspace.
const CHART_RULES = Object.entries({ ...CHART_SETTINGS, ...CHART_QUESTIONS }).map((
  [key, values],
) => ({
  name: `chart-${key}` as ThemeSettingName,
  values,
}));

/** Settings of the theme code that a reader can change one by one, by group. */
export const SETTING_GROUPS: Readonly<Record<string, readonly ThemeSettingName[]>> = {
  color: [
    'primary',
    'primary-dark',
    'errors',
    'gray',
    'tint',
    'ground',
    'sidebar',
    'topbar',
    'scheme',
  ],
  fonts: FONT_SETTINGS,
  shape: SHAPE_SETTINGS,
  components: FORM_NAMES,
  icons: ['icons'],
  charts: CHART_RULES.map(({ name }) => name),
};

/** The word that follows a value in the header of its group, for example "Warm gray". */
const VALUE_WORDS = {
  color: {
    gray: 'gray',
    tint: 'tint',
    ground: 'page',
    sidebar: 'sidebar',
    topbar: 'top bar',
    errors: 'errors',
  },
  shape: {
    corners: 'corners',
    'card-corners': 'cards',
    'button-corners': 'buttons',
    'field-corners': 'fields',
    density: 'spacing',
    shadows: 'shadows',
    borders: 'borders',
    lines: 'lines',
  },
} as const;
const FROM_THEME = 'Theme default';
const USES = [
  { id: 'new', label: 'New app' },
  { id: 'existing', label: 'Existing app' },
  { id: 'agent', label: 'Agent prompt' },
] as const;

function themeGroup(presets: readonly PresetChoice[], current: PresetChoice): string {
  // "Studio" stands in the title of its group. A theme with a namesake gets it with all themes.
  const names = new Set(presets.map(label));
  const card = (preset: PresetChoice): string =>
    `<label class="ns-theme-card" data-option><input type="radio" name="theme" value="${
      e(preset.id)
    }"${preset.id === current.id ? ' checked' : ''} data-code="${e(preset.code)}" data-label="${
      e(label(preset))
    }"${preset.style ? ` data-style="${e(preset.style)}"` : ''} data-language="${
      e(preset.language)
    }" data-words="${e(`${label(preset)} ${preset.id} ${preset.accent}`)}"${
      preset.checkedPairs ? ` data-checked-pairs="${preset.checkedPairs}"` : ''
    }${
      preset.swatch
        ? ` data-primary="${e(preset.swatch.light.primary)}" data-primary-dark="${
          e(preset.swatch.dark.primary)
        }" data-error="${e(preset.swatch.light.error)}" data-error-dark="${
          e(preset.swatch.dark.error)
        }"`
        : ''
    }${
      Object.entries({ ...preset.surfaces, ...preset.fonts, ...preset.shapeSettings })
        .map(([name, value]) => ` data-${name}="${value}"`).join('')
    }>${thumb(preset)}<span class="ns-theme-card__name">${
      e(label(preset)).replace(
        /^Studio /,
        `<span class="${names.has(label(preset).slice(7)) ? 'ns-twin' : 'ns-sr-only'}">$&</span>`,
      )
    }</span></label>`;
  const groups = PRESET_GROUPS.map(({ id, label: title }) => ({
    title,
    cards: presets.filter((p) => (p.group ?? presetGroup(p.id, p.language)) === id),
  })).filter(({ cards }) => cards.length);
  const [first, ...others] = groups;
  const more = others.reduce((sum, { cards }) => sum + cards.length, 0);
  return '<div class="ns-set" data-setting="theme" data-words="Theme preset style start"><fieldset class="ns-choices"><legend class="ns-sr-only">Theme</legend>' +
    `<div data-option-group><div class="ns-set__head"><p class="ns-caption">${first.title}</p><span class="ns-set__actions">${
      lockButton('theme', 'Theme')
    }</span></div><div class="ns-theme-grid">${first.cards.map(card).join('')}${
      more
        ? `<button type="button" class="ns-theme-card ns-theme-more" data-more-themes aria-expanded="false" aria-controls="ns-more-themes"><span class="ns-thumb" aria-hidden="true">+${more}</span><span class="ns-theme-card__name" data-more-label data-all="All themes" data-fewer="Fewer themes">All themes</span></button>`
        : ''
    }</div></div><div class="ns-more-themes" id="ns-more-themes" hidden>${
      others.map(({ title, cards }) =>
        `<div data-option-group><p class="ns-caption">${title}${
          cards.some(({ id }) => id === 'glass')
            ? ' · Glass and Liquid use solid cards.'
            : ''
        }</p><div class="ns-theme-grid">${cards.map(card).join('')}</div></div>`
      ).join('')
    }</div></fieldset></div>`;
}

const COLOR_OF = { light: 'primary', dark: 'primary-dark' } as const;
/** The brand color of a theme in one mode. */
const chip = (preset: PresetChoice, scheme: 'light' | 'dark'): string =>
  `<span class="ns-chip" data-color-chip="${COLOR_OF[scheme]}" style="--chip:${
    e(preset.swatch?.[scheme].primary ?? '#000000')
  }"></span>`;

function colorGroup(preset: PresetChoice, samples: ComponentCatalog['surfaces']): string {
  const field = (
    key: string,
    title: string,
    scheme: 'light' | 'dark',
    body: string,
    hint: string,
  ): string => {
    const color = e(preset.swatch?.[scheme].primary ?? '#000000');
    return setting(
      key,
      title,
      FROM_THEME,
      `<div class="ns-color">${body}<div class="ns-color__row"><input type="color" data-color-picker="${key}" aria-label="${title}: picker" value="${color}"><input type="text" data-color-field="${key}" aria-label="${title}: value" aria-describedby="ns-${key}-message ns-${key}-warning ns-${key}-hint" maxlength="128" autocomplete="off" spellcheck="false" placeholder="Hex, OKLCH or a CSS name"></div><p class="ns-color__message" data-tone="error" id="ns-${key}-message" role="status" data-color-message="${key}"></p><p class="ns-hint" data-errors-close="${key}" hidden><span id="ns-${key}-warning"></span> <button type="button" class="ns-text-button" data-use-errors="${key}">Change the error color</button></p><dl class="ns-parts" data-color-parts="${scheme}"></dl><p class="ns-hint" id="ns-${key}-hint">${hint}</p></div>`,
      {
        own: true,
        words: 'color accent primary buttons links hex oklch contrast readable',
        visual: chip(preset, scheme),
      },
    );
  };
  const swatches = BRAND_CHOICES.map(({ label: name, color }) =>
    `<label class="ns-tile" data-option title="${name}"><input type="radio" name="primary" value="${color}" data-label="${name}" data-words="${name}"><span class="ns-chip" style="--chip:${color}"></span><span class="ns-sr-only">${name}</span></label>`
  ).join('');
  return field(
    'primary',
    'Brand color',
    'light',
    choices('brand', 'Brand color', swatches),
    'Buttons keep your color. Links, bars in the revenue chart, the focus ring and text on buttons use shades with enough contrast.',
  ) +
    field(
      'primary-dark',
      'Dark mode color',
      'dark',
      '',
      'Without a value, dark mode uses your brand color, or a lighter shade of it when the contrast is too low.',
    ) + errorSetting(preset) + surfaceSettings(samples) + areaSettings(preset) +
    `<details class="ns-pairs" data-pairs data-failed="The colors could not be checked. Reload this page to try again."><summary>${
      glyph('check')
    }<span data-pairs-title>Check the contrast</span><span class="ns-chevron" aria-hidden="true"></span></summary><div data-pairs-body role="region" tabindex="0" aria-label="Contrast of all pairs"></div></details>`;
}

/** Colors that follow the gray of the theme. The script sets its hue and chroma. */
const GRAY_STYLE = styled(['--chip:oklch(0.6 var(--gray-chroma) var(--gray-hue))']);
const TINT_STYLE = styled([
  '--tint:oklch(var(--tint-light,0.92) calc(var(--gray-chroma) * var(--tint-share)) var(--gray-hue))',
]);

/** The colors of a page sample in the gray that shows, as the settings would mix them. */
const GROUND_STYLE = ['pg', 'cd', 'cl'].map((key) =>
  `--g-${key}:oklch(from var(--t-${key}) l calc(var(--gray-chroma) * var(--tint-share) * var(--dark-share,min(0.5 + (1 - l) * 6,(1 - l) * 60))) var(--gray-hue))`
);

/** The gray of the theme, how much of its color it shows, and the page that the cards lie on. */
function surfaceSettings(samples: ComponentCatalog['surfaces']): string {
  const option = (
    name: string,
    item: SurfaceChoice,
    visual: string,
    data = '',
  ): string =>
    `<label class="ns-option ns-option--${name}" data-option${
      item.detail ? ` data-light="${e(item.detail.light)}" data-dark="${e(item.detail.dark)}"` : ''
    }><input type="radio" name="${name}" value="${item.id}" data-label="${item.label}" data-words="${
      e([item.label, item.detail?.light, item.detail?.dark].filter(Boolean).join(' '))
    }"${data}>${visual}<span class="ns-option__text">${item.label}</span></label>`;
  const grays = GRAY_CHOICES.map((item) => {
    const { hue, chroma, steps } = samples?.grays[item.id] ?? { hue: 0, chroma: 0, steps: [] };
    const ramp = steps.map((color) => `<i style="--step:${color}"></i>`).join('');
    return option(
      'gray',
      item,
      `<span class="ns-ramp" aria-hidden="true">${ramp}</span>`,
      ` data-hue="${hue}" data-chroma="${chroma}"`,
    );
  }).join('');
  const tints = TINT_CHOICES.map((item) =>
    option(
      'tint',
      item,
      `<span class="ns-tint" data-tint="${item.id}"${TINT_STYLE} aria-hidden="true"></span>`,
    )
  ).join('');
  const grounds = GROUND_CHOICES.map((item) => {
    const vars = Object.entries(samples?.grounds[item.id] ?? {}).flatMap(([scheme, colors]) =>
      ['pg', 'cd', 'cl'].map((key, index) => `--sw-${scheme[0]}-${key}:${colors[index]}`)
    );
    return option(
      'ground',
      item,
      `<span class="ns-ground" aria-hidden="true"${
        styled([...vars, ...GROUND_STYLE])
      }><i></i><i></i></span>`,
    );
  }).join('');
  return setting(
    'gray',
    'Gray',
    FROM_THEME,
    `<div class="ns-color">${
      choices('gray', 'Gray', grays)
    }<label class="ns-hue" data-gray-own style="--hues:${
      samples?.hues.join(',')
    }"><span>Own hue</span><input type="range" min="0" max="359" data-gray-hue data-chroma="${samples?.ownChroma}" aria-label="Gray: own hue in degrees"><span class="ns-hue__value" data-hue-value></span></label><p class="ns-hint">The page, cards, lines and text take this gray. The contrast stays high enough.</p></div>`,
    {
      own: true,
      words: 'grey neutral base hue warm cool background',
      visual: `<span class="ns-chip"${GRAY_STYLE} aria-hidden="true"></span>`,
    },
  ) +
    setting(
      'tint',
      'Tint of the gray',
      'Medium',
      `<div class="ns-color">${
        choices('tint', 'Tint of the gray', tints)
      }<p class="ns-hint" data-no-tint hidden>This gray has no color, so a tint does not show. Choose another gray first.</p></div>`,
      {
        own: true,
        words: 'strength saturation',
        visual: `<span class="ns-chip ns-tint"${TINT_STYLE} aria-hidden="true"></span>`,
      },
    ) +
    setting(
      'ground',
      'Page and cards',
      FROM_THEME,
      `<div class="ns-color">${
        choices('ground', 'Page and cards', grounds)
      }<p class="ns-hint" data-page-hint="The shade of the page, and of the cards on it."></p></div>`,
      {
        own: true,
        words: 'ground background surface white paper',
        visual: '<span class="ns-chip ns-ground" data-page-chip aria-hidden="true"><i></i></span>',
      },
    );
}

/** One choice: a picture above the name of the value. */
const pictureOption = (name: string, { id, label }: SurfaceChoice, visual: string): string =>
  `<label class="ns-option ns-option--${name}" data-option><input type="radio" name="${name}" value="${id}" data-label="${label}" data-words="${label}">${visual}<span class="ns-option__text">${label}</span></label>`;

/** The color of errors, for a brand color that looks like the one of the theme. */
function errorSetting(preset: PresetChoice): string {
  const options = ERROR_CHOICES.map((item, index) =>
    pictureOption(
      'errors',
      item,
      `<span class="ns-sample-color" style="--light:var(--sw-l-e${index + 1});--dark:var(--sw-d-e${
        index + 1
      })"></span>`,
    )
  ).join('');
  return setting(
    'errors',
    'Error color',
    FROM_THEME,
    `<div class="ns-color" data-area-colors${styled(swatchVars(preset.swatch, ['errors']))}>${
      choices('errors', 'Error color', options)
    }<p class="ns-hint">Applies to error messages, invalid fields and delete buttons.</p></div>`,
    {
      own: true,
      words: 'destructive danger red mistake delete',
      visual: `<span class="ns-chip" data-error-chip style="--chip:${
        e(preset.swatch?.light.error ?? '#000000')
      }"></span>`,
    },
  );
}

const AREA_ROWS = [
  { name: 'sidebar', title: 'Sidebar', words: 'navigation menu side frame' },
  { name: 'topbar', title: 'Top bar', words: 'header navigation menu frame' },
] as const;

/** The color of the two parts around a page, and the mode that a new visitor sees. */
function areaSettings(preset: PresetChoice): string {
  const colors = styled(swatchVars(preset.swatch, THUMB_KEYS));
  const areas = AREA_ROWS.map(({ name, title, words }) => {
    const picture = (value: string, className = ''): string =>
      `<span class="${className}ns-area" data-area="${name}" data-value="${value}"${
        className ? ` data-area-chip${colors}` : ''
      } aria-hidden="true"><i></i></span>`;
    const options = AREA_CHOICES.map((item) => pictureOption(name, item, picture(item.id))).join(
      '',
    );
    return setting(
      name,
      title,
      FROM_THEME,
      `<div class="ns-color"><div class="ns-areas" data-area-colors${colors}>${
        choices('area', title, options)
      }</div><p class="ns-hint">Page follows the current mode. Light and Dark stay fixed. Brand can darken in dark mode.</p></div>`,
      { own: true, words: `color background ${words}`, visual: picture('theme', 'ns-chip ') },
    );
  }).join('');
  const glyphs = { device: 'desktop', light: 'light', dark: 'dark' } as const;
  const modes = SCHEME_CHOICES.map((item) =>
    pictureOption('scheme', item, glyph(glyphs[item.id as keyof typeof glyphs]))
  ).join('');
  return areas + setting(
    'scheme',
    'Start mode',
    'Device',
    `<div class="ns-color">${
      choices('mode', 'Start mode', modes)
    }<p class="ns-hint">New visitors start in this mode. Device follows their system setting.</p></div>`,
    { own: true, words: 'light dark scheme system' },
  );
}

const KIND_LABELS: Readonly<Record<FontKind, string>> = {
  sans: 'Sans serif',
  serif: 'Serif',
  mono: 'Monospace',
  display: 'Display',
};
const FONT_ROWS: Readonly<
  Record<FontSettingName, { readonly title: string; readonly words: string; readonly use: string }>
> = {
  body: {
    title: 'Text font',
    words: 'body copy typeface family typography',
    use:
      'Text, menus and forms. Headings, labels and numbers follow where the theme has the same font for them.',
  },
  heading: {
    title: 'Heading font',
    words: 'titles display typeface family typography',
    use: 'Page titles and, in most themes, large figures.',
  },
  'label-font': {
    title: 'Label font',
    words: 'buttons badges typeface family typography',
    use: 'Field labels, badges and small titles. In some themes, buttons keep the text font.',
  },
  'number-font': {
    title: 'Number font',
    words: 'figures tables data typeface family typography',
    use: 'Numbers in charts and numeric columns of data tables.',
  },
};

/** Pairs of fonts first, then one row for each place where a font shows. */
function fontsGroup(preset: PresetChoice): string {
  const family = (id = ''): string => e(findCatalogFont(id)?.family ?? '');
  const pairs = FONT_PAIRS.map((pair, index) => {
    const { heading, body, 'label-font': labels, 'number-font': numbers } = pair;
    const words = [...new Set([heading, body, labels, numbers])].flatMap((id) =>
      id ? family(id) : []
    );
    const others = labels === numbers && labels
      ? `Labels, numbers: ${family(labels)}`
      : labels
      ? `Labels: ${family(labels)}`
      : numbers
      ? `Numbers: ${family(numbers)}`
      : '';
    const detail = heading !== body
      ? `<small data-font="${body}">${family(body)}</small>`
      : others
      ? ''
      : '<small>Headings and text</small>';
    const more = others && `<small>${others}</small>`;
    return `<label class="ns-option ns-option--pair" data-option title="${
      words.join(', ')
    }"><input type="radio" name="pair" value="${index}" data-fonts="${
      e(JSON.stringify(pair))
    }" data-label="${[...new Set([family(heading), family(body)])].join(', ')}" data-words="${
      words.join(' ')
    } ${
      KIND_LABELS[findCatalogFont(heading!)!.kind]
    }"><span class="ns-option__text"><strong data-font="${heading}">${
      family(heading)
    }</strong>${detail}${more}</span></label>`;
  }).join('');
  const rows = FONT_SETTINGS.map((name) => {
    const { title, words, use } = FONT_ROWS[name];
    // Numbers stand in columns, so fonts with one width for all characters come first there.
    const kinds = name === 'number-font'
      ? [...FONT_KINDS].sort((a, b) => Number(b === 'mono') - Number(a === 'mono'))
      : FONT_KINDS;
    const list = kinds.map((kind) =>
      `<div data-option-group><p class="ns-caption">${
        KIND_LABELS[kind]
      }</p><div class="ns-options ns-options--font">${
        FONT_CATALOG.filter((font) =>
          font.kind === kind && (name !== 'body' || TEXT_FONT_IDS.includes(font.id))
        ).map(({ id, family }) =>
          `<label class="ns-option ns-option--font" data-option><input type="radio" name="${name}" value="${id}" data-label="${family}" data-words="${family} ${
            KIND_LABELS[kind]
          }"><span class="ns-option__text" data-font="${id}">${family}</span></label>`
        ).join('')
      }</div></div>`
    ).join('');
    return setting(
      name,
      title,
      FROM_THEME,
      `<div class="ns-color"><fieldset class="ns-choices ns-fonts"><legend class="ns-sr-only">${title}</legend>${list}</fieldset><p class="ns-hint">${use} Theme default: <span data-theme-font="${name}">${
        family(preset.fonts?.[name])
      }</span>.</p></div>`,
      {
        own: true,
        words: `font ${words}`,
        visual: `<span class="ns-chip ns-chip--font" data-font-chip="${name}" data-font="${
          preset.fonts?.[name]
        }" aria-hidden="true">Ag</span>`,
      },
    );
  }).join('');
  return setting(
    'pair',
    'Font pair',
    FROM_THEME,
    `<div class="ns-color">${
      choices('pair', 'Font pair', pairs)
    }<p class="ns-hint">A pair replaces the fonts that you chose in the rows below.</p></div>`,
    { words: 'fonts combination typeface typography' },
  ) + rows;
}

function chartsGroup(): string {
  const labels: Record<string, string> = {
    marks: 'Mark fill',
    axis: 'Value axis',
    grid: 'Grid',
    readout: 'Readout',
    curve: 'Line shape',
    highlight: 'Highlight',
    time: 'Over time',
    trend: 'Trend',
    share: 'Share',
    goal: 'Goal',
    hours: 'Hours',
    days: 'Days',
    cohort: 'Cohort',
    funnel: 'Funnel',
    ranking: 'Ranking',
    spread: 'Spread',
    compare: 'Compare',
    rows: 'Rows',
  };
  return CHART_RULES.map(({ name, values }) => {
    const title = labels[name.slice(6)];
    const options = ['', ...values].map((value) => {
      const caption = value ? value[0].toUpperCase() + value.slice(1) : FROM_THEME;
      return `<label class="ns-option" data-option><input type="radio" name="${name}" value="${value}" data-label="${caption}"${
        value ? '' : ' checked'
      }><span class="ns-option__text">${caption}</span></label>`;
    }).join('');
    return setting(name, title, FROM_THEME, choices(name, title, options), {
      own: true,
      words: 'Charts ' + values.join(' '),
    });
  }).join('');
}

const SHAPE_ROWS: Readonly<
  Record<
    ShapeSettingName,
    {
      readonly title: string;
      readonly words: string;
      readonly use: string;
      readonly choices: readonly SurfaceChoice[];
    }
  >
> = {
  corners: {
    title: 'Corners',
    words: 'radius rounded square',
    use:
      'This is the Corners setting below the preview. The next three rows override it for cards, buttons and fields.',
    choices: CORNER_CHOICES,
  },
  'card-corners': {
    title: 'Card corners',
    words: 'radius rounded square dialog',
    use: 'Cards, dialogs and other large parts.',
    choices: CORNER_CHOICES,
  },
  'button-corners': {
    title: 'Button corners',
    words: 'radius rounded square pill badge tab navigation',
    use: 'Buttons, badges, tabs and the entries of the sidebar.',
    choices: CORNER_CHOICES,
  },
  'field-corners': {
    title: 'Field corners',
    words: 'radius rounded square input select checkbox',
    use: 'Fields and checkboxes. A checkbox is never round, so nobody takes it for a radio button.',
    choices: CORNER_CHOICES,
  },
  density: {
    title: 'Density',
    words: 'spacing size height space',
    use: 'The height of buttons, fields and table rows, and the space around them.',
    choices: DENSITY_CHOICES,
  },
  shadows: {
    title: 'Shadows',
    words: 'depth elevation flat',
    use:
      'Menus gives a shadow only to menus and dialogs. Offset and Block have a hard edge without blur.',
    choices: SHADOW_CHOICES,
  },
  borders: {
    title: 'Borders',
    words: 'width stroke outline',
    use: 'The width of borders. Screens with a low resolution show Medium like Thin.',
    choices: BORDER_CHOICES,
  },
  lines: {
    title: 'Lines',
    words: 'contrast rules dividers outline table',
    use: 'How dark the borders of cards and the lines in tables are. Fields keep a clear border.',
    choices: LINE_CHOICES,
  },
};
/** How the header of the group names a value that does not read well before the word "shadows". */
const SHADOW_NAMES: Readonly<Record<string, string>> = {
  none: 'No shadows',
  menus: 'Shadows on menus',
};

/** What one value of a shape setting looks like. */
function shapePicture(
  name: ShapeSettingName,
  id: string,
  samples: ComponentCatalog['shapes'],
): string {
  const corners = samples?.corners[id];
  const density = samples?.density[id];
  const shadow = samples?.shadows[id];
  const line = samples?.lines[id];
  const surface = samples?.surface;
  // The pictures are smaller than the parts, and so are their corners.
  const small = (size = 0, share: number): string => `${Math.round(size * share * 10) / 10}px`;
  const vars = {
    corners: [`--v:${small(corners?.card, 0.75)}`],
    'card-corners': [`--v:${small(corners?.card, 0.45)}`],
    'button-corners': [`--v:${small(Math.min(18, corners?.button ?? 0), 0.6)}`],
    'field-corners': [`--v:${small(corners?.field, 0.6)}`],
    density: [
      `--v:${small(density?.gap, 0.45)}`,
      `--h:${small((density?.height ?? 0) - 20, 0.25)}`,
    ],
    shadows: [`--v:${shadow?.card}`, `--m:${shadow?.menu}`],
    borders: [`--v:${small(samples?.borders[id], 2)}`],
    lines: [`--v:${line?.border}`, `--r:${line?.rule}`],
  }[name];
  if (surface && (name === 'shadows' || name === 'lines')) {
    vars.push(`--t-pg:${surface.bg}`, `--t-cd:${surface.card}`);
    if (name === 'shadows') vars.push(`--t-cl:${surface.border}`);
  }
  const parts = (CORNER_SETTINGS as readonly string[]).includes(name)
    ? '<span class="ns-corner"></span>'
    : '<i></i>'.repeat(name === 'borders' ? 1 : name === 'shadows' ? 2 : 3);
  return `<span class="ns-shape" data-shape="${name}"${
    styled(vars)
  } aria-hidden="true">${parts}</span>`;
}

/** Corners, space, shadows and lines: one row for each setting. */
function shapeGroup(samples: ComponentCatalog['shapes']): string {
  return SHAPE_SETTINGS.map((name) => {
    const { title, words, use, choices: values } = SHAPE_ROWS[name];
    const options = values.map(({ id, label }) =>
      `<label class="ns-option" data-option><input type="radio" name="${name}" value="${id}" data-label="${label}" data-words="${label}"${
        name === 'shadows' && SHADOW_NAMES[id] ? ` data-header="${SHADOW_NAMES[id]}"` : ''
      }>${shapePicture(name, id, samples)}<span class="ns-option__text">${label}</span></label>`
    ).join('');
    const columns = (CORNER_SETTINGS as readonly string[]).includes(name) ? 'corners' : name;
    return setting(
      name,
      title,
      FROM_THEME,
      `<div class="ns-color">${
        choices(columns, title, options)
      }<p class="ns-hint">${use}</p></div>`,
      {
        own: true,
        words,
        visual:
          `<span class="ns-chip ns-chip--shape" data-shape-chip="${name}" aria-hidden="true"></span>`,
      },
    );
  }).join('');
}

const FORM_LABELS: Readonly<Record<FormName, string>> = {
  buttons: 'Buttons',
  fields: 'Fields',
  checks: 'Checks and radios',
  switches: 'Switches',
  choices: 'Choice lists',
  tabs: 'Tabs',
  badges: 'Badges',
  menus: 'Menus',
  dialogs: 'Dialogs',
  messages: 'Messages',
  paging: 'Page numbers',
  meters: 'Progress',
  steps: 'Steps',
  dates: 'Calendar',
  avatars: 'Avatars',
  empty: 'Empty states',
  focus: 'Focus ring',
};

/** Radio groups use the same order as the CLI flag help and theme JSON. */
function componentGroup(): string {
  return FORM_RULES.map(({ name, values }) => {
    const title = FORM_LABELS[name];
    const options = values.map((value) => {
      const label = value.charAt(0).toUpperCase() + value.slice(1);
      return `<label class="ns-option" data-option><input type="radio" name="${name}" value="${value}" data-label="${label}"><span class="ns-option__text">${label}</span></label>`;
    }).join('');
    return setting(name, title, FROM_THEME, choices('forms', title, options), {
      own: true,
      words: 'component forms ' + name,
    });
  }).join('');
}

/** A group with one setting shows its choices at once. */
function iconsGroup(catalog: ComponentCatalog): string {
  const options = ICON_LIBRARIES.map((set) =>
    `<label class="ns-option ns-option--icons" data-option><input type="radio" name="icons" value="${set.id}"${
      set.id === DEFAULT_ICON_LIBRARY ? ' checked' : ''
    } data-label="${e(set.label)}" data-words="${
      e(`${set.label} ${set.detail}`)
    }"><span class="ns-glyphs" aria-hidden="true">${
      (catalog.icons?.[set.id] ?? []).join('')
    }</span><span class="ns-option__text"><strong>${e(set.label)}</strong><small>${
      e(set.detail)
    }</small></span></label>`
  ).join('');
  return `<div class="ns-set" data-setting="icons" data-words="Icons glyphs library"><div class="ns-set__head"><p class="ns-caption">Icon set</p>${
    actions('icons', 'Icons')
  }</div>${
    choices('icons', 'Icon set', options)
  }<p class="ns-hint">New apps read the icon set from <code>lib/theme/settings.ts</code>.</p></div>`;
}

interface Choice {
  readonly id: string;
  readonly label: string;
  /** The choice shows this glyph, and its label is the tooltip. */
  readonly glyph?: keyof typeof GLYPHS;
}
const segmented = (name: string, legend: string, items: readonly Choice[]): string =>
  `<fieldset class="ns-seg" data-seg="${name}" data-builder-lock disabled><legend class="ns-sr-only">${legend}</legend>${
    items.map((item, index) =>
      `<label${
        item.glyph ? ` title="${e(item.label)}"` : ''
      }><input type="radio" name="${name}" value="${item.id}"${
        index === 0 ? ' checked' : ''
      }><span>${
        item.glyph
          ? `${glyph(item.glyph)}<span class="ns-sr-only">${e(item.label)}</span>`
          : e(item.label)
      }</span></label>`
    ).join('')
  }</fieldset>`;
/** The same choices as a list, for a place without room for all of them. */
const choiceList = (name: string, legend: string, items: readonly Choice[]): string =>
  `<span class="ns-select"><select data-choices="${name}" aria-label="${legend}" data-builder-lock disabled>${
    items.map(({ id, label }) => `<option value="${id}">${e(label)}</option>`).join('')
  }</select><span class="ns-chevron" aria-hidden="true"></span></span>`;

/** The same three settings stay within reach while the desktop preview follows the panel. */
const quickSettings = '<div class="ns-quick" role="group" aria-label="Quick settings">' +
  '<div><label for="ns-quick-color">Brand color</label><div class="ns-color__row">' +
  '<input type="color" data-quick-picker aria-label="Choose a brand color" data-builder-lock disabled>' +
  '<input type="text" id="ns-quick-color" aria-describedby="ns-quick-error" maxlength="128" autocomplete="off" spellcheck="false" data-builder-lock disabled>' +
  '</div><p class="ns-color__message" data-tone="error" id="ns-quick-error" role="status"></p></div>' +
  `<label>Corners${
    choiceList('corners', 'Corners', [{ id: '', label: FROM_THEME }, ...CORNER_CHOICES])
  }</label>` +
  `<label>Icons${choiceList('icons', 'Icons', ICON_LIBRARIES)}</label>` +
  '<button type="button" class="ns-quick__contrast" data-quick-contrast data-builder-lock disabled>Check contrast</button>' +
  '<a class="ns-quick__parts" href="#ns-group-shape" data-choose="shape" data-quick-parts hidden></a></div>';

const copyButton = (kind: string, title: string): string =>
  `<button type="button" class="ns-button" data-copy="${kind}" data-builder-lock disabled>${
    glyph(kind === 'link' ? 'link' : 'copy')
  }<span data-copy-label>${title}</span></button>`;

/** The main button. The list beside it says what it copies. */
const copyCommand = `<div class="ns-copy" role="group" aria-label="Use this theme">${
  choiceList('use', 'Use the theme in', USES)
}<button type="button" class="ns-button" data-copy="command" data-builder-lock disabled>${
  glyph('copy')
}<span><span data-copy-label>Copy</span><span data-copy-what> command</span></span></button></div>`;

/** Keep each option of a command on one line, and mark the words that change with the theme. */
const written = (value: string): string =>
  e(value).replaceAll(/--(?!preset)[\w-]+(?:=\S+| [a-z]+)?/g, '<span class="ns-flag">$&</span>')
    .replaceAll('--preset', '<span class="ns-flag">--preset</span>')
    .replaceAll(/ns2_[\w.-]+/g, '<span class="ns-flag" data-written-code>$&</span>')
    .replaceAll(
      /fresh-ui-theme-[\w-]+/g,
      '<span class="ns-flag" data-written-skill>$&</span>',
    );

/** What a reader does with the theme: a new app, an existing app or a task for a coding agent. */
function commandSection(cli: string, preset: PresetChoice): string {
  const block = (kind: string, title: string, value: string, end = ''): string =>
    `<div class="ns-terminal" data-code-block><div class="ns-terminal__head">${
      glyph(title.startsWith('Terminal') ? 'terminal' : 'file')
    }<span>${title}</span><button type="button" class="ns-icon-button" data-copy="${kind}" aria-label="Copy: ${title}" title="Copy" data-builder-lock disabled>${
      glyph('copy')
    }${glyph('check', 'ns-copied')}</button></div><pre><code data-preset-command="${kind}">${
      written(value)
    }${end}</code></pre></div>`;
  const create = `${cli} init my-app --from shop --yes --preset ${preset.code}`;
  const apply = `${cli} ui:apply --preset ${preset.code}`;
  const guide = (file: string): string =>
    `apps/my-app-web/.agents/skills/fresh-ui-theme-${preset.id}/${file}`;
  const more = (title: string, body: string): string =>
    `<details class="ns-files"><summary>${title}<span class="ns-chevron" aria-hidden="true"></span></summary>${body}</details>`;
  const list = (rows: readonly (readonly [string, string])[]): string =>
    `<ul>${rows.map(([term, text]) => `<li>${term}<span>${text}</span></li>`).join('')}</ul>`;
  const options = (rows: readonly (readonly [string, string])[]): string =>
    more(
      'Command options',
      list([
        ...rows,
        [code('--preset'), 'The theme and each setting that you changed.'],
        [
          code('--minimum-dependency-age=0'),
          'Deno also installs a version from the last 24 hours.',
        ],
      ]),
    );
  return '<section class="ns-builder__output" id="ns-command" aria-labelledby="ns-command-title">' +
    `<div class="ns-out-head"><h2 id="ns-command-title" tabindex="-1">Use this theme</h2>${
      segmented('use', 'Use the theme in', USES)
    }</div>` +
    '<div data-command-for="new">' + block('new', 'Terminal', create) +
    '<p class="ns-out-note">You need Deno. The command downloads the CLI and creates <code>my-app</code> from the shop starter, with this theme.</p>' +
    options([
      [code('--from shop'), 'Leave it out for an app without the shop.'],
      [code('--yes'), 'Takes the default answer to every question.'],
    ]) + '</div>' +
    '<div data-command-for="existing">' +
    block('existing', 'Terminal, in the folder of your web app', apply) +
    '<p class="ns-out-note">Your components and <code>tokens/semantic.tokens.json</code> stay as they are.</p>' +
    more(
      'Files the command writes',
      list([
        [
          code('lib/theme/settings.ts'),
          'Icon and chart settings. In older apps, connect IconProvider and ChartProvider in routes/_app.tsx.',
        ],
        [code('assets/tokens.css'), 'Colors, sizes and fonts of the theme.'],
        [
          code('assets/'),
          [
            'styles.css',
            'theme-bridge.css',
            'tokens.json',
            'fonts.json',
            'theme-preset.json',
            'guest-tokens.css',
            'mcp-ui-styles.json',
          ].map(code).join(', ') + '. They come from the same theme.',
        ],
        [
          code('tokens.config.json'),
          `<code data-written-preset>"preset": "${e(preset.id)}"</code>`,
        ],
        [
          code('components.json'),
          `<code data-written-config>"style": "${e(preset.style ?? DEFAULT_STYLE)}"</code>`,
        ],
        [code('fresh-ui.lock.json'), 'The state of each file, for later updates.'],
        [
          `<code>.agents/skills/<span data-written-skill>fresh-ui-theme-${
            e(preset.id)
          }</span>/</code>`,
          'The design rules of the theme: <code>DESIGN.md</code> and <code>SKILL.md</code>.',
        ],
      ]),
    ) + options([]) +
    more(
      'Run it as a task',
      block('task', 'deno.json', `{\n  "tasks": {\n    "theme": "${apply}"\n  }\n}`) +
        '<p class="ns-out-note">Then run <code>deno task theme</code>.</p>',
    ) + '</div>' +
    '<div data-command-for="agent">' +
    block(
      'agent',
      'Prompt for a coding agent',
      `Create a NetScript app with this command:\n\n${create}\n\nBefore you change a page, read:\n- ${
        guide('DESIGN.md')
      }\n- ${guide('SKILL.md')}`,
    ) + '</div>' +
    '<div class="ns-code"><label for="ns-preset-code">Theme code</label>' +
    `<textarea id="ns-preset-code" data-preset-code readonly rows="1" spellcheck="false">${
      e(preset.code)
    }</textarea><span class="ns-code__actions">${copyButton('code', 'Copy code')}${
      copyButton('link', 'Copy link')
    }<button type="button" class="ns-button" data-download-theme data-builder-lock disabled>${
      glyph('download')
    }Download JSON</button></span></div>` +
    '<p class="ns-out-note">The code holds the theme and each setting that you changed. To get the code of an app, run <code>' +
    `${cli} ui:preset read</code> in the folder of its web app.</p>` +
    '<noscript><p>Enable JavaScript to change the theme. The command above uses Studio Utility.</p></noscript>' +
    '</section>';
}

/** The builder: settings in groups, a live Acme preview and the command. */
export function builderPage(
  catalog: ComponentCatalog,
  options: { readonly release?: string } = {},
): ReferencePage {
  const presets = catalog.presets;
  const preset = presets.find((preset) => preset.id === DEFAULT_PRESET)!;
  const icons = ICON_LIBRARIES.find((set) => set.id === DEFAULT_ICON_LIBRARY)!;
  const cli = `deno run -A --minimum-dependency-age=0 jsr:@netscript/cli${
    options.release ? '@' + options.release : ''
  }`;
  const previewSrc = `${SCREENS_URL}?component=${DEFAULT_SCREEN}&amp;theme=${DEFAULT_PRESET}`;
  const undoButton =
    `<button type="button" class="ns-icon-button" data-undo aria-disabled="true" aria-label="Undo" title="Undo" aria-keyshortcuts="Control+Z Meta+Z" data-builder-lock disabled>${
      glyph('undo')
    }</button>`;

  const panel = '<section class="ns-builder__panel" id="ns-settings" aria-label="Theme settings">' +
    '<p class="ns-jump"><a href="#ns-preview">Go to the preview</a><a href="#ns-command">Go to the command</a></p>' +
    '<div class="ns-panel-head" role="group" aria-label="Changes">' +
    `${undoButton}<button type="button" class="ns-icon-button" data-redo aria-disabled="true" aria-label="Redo" title="Redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" data-builder-lock disabled>${
      glyph('redo')
    }</button><button type="button" class="ns-text-button" data-reset aria-disabled="true" data-builder-lock disabled title="Start again with ${
      e(label(preset))
    }, without locks">Reset</button><button type="button" class="ns-text-button ns-panel-head__code" data-open-code aria-expanded="false" aria-controls="ns-open-code">Import</button><button type="button" class="ns-button" data-shuffle aria-keyshortcuts="R" title="Another theme with other colors, fonts, shapes, icons and charts. Locked settings stay." data-builder-lock disabled>${
      glyph('shuffle')
    }<span>Shuffle</span></button></div>` +
    '<form class="ns-import" id="ns-open-code" data-preset-import hidden><label for="ns-preset-import">Theme code, shared link, theme ID or JSON</label><div class="ns-import__row"><input id="ns-preset-import" name="preset" autocomplete="off" spellcheck="false" required aria-describedby="ns-import-message" placeholder="ns2_studio-cloud"><button type="submit" class="ns-button">Open</button></div><button type="button" data-open-file class="ns-button" data-builder-lock disabled>Open JSON file</button><input type="file" data-theme-file accept=".json,application/json" aria-label="Theme JSON file" hidden><p>Files open in your browser.</p><p id="ns-import-message" role="status" data-import-message></p></form>' +
    `<div class="ns-find">${
      glyph('search')
    }<input type="search" data-find aria-label="Find a setting" placeholder="Find a setting" autocomplete="off" spellcheck="false"></div><p class="ns-find__result" role="status" data-find-result></p>` +
    '<form data-builder-controls aria-label="Settings"><fieldset class="ns-builder__fields" data-builder-lock disabled><legend class="ns-sr-only">Settings</legend>' +
    group('theme', 'Theme', themeGroup(presets, preset), { open: true, values: label(preset) }) +
    group('color', 'Color', colorGroup(preset, catalog.surfaces), {
      open: true,
      values: FROM_THEME,
    }) +
    group('fonts', 'Fonts', fontsGroup(preset), { values: FROM_THEME }) +
    group('shape', 'Shape', shapeGroup(catalog.shapes), { values: FROM_THEME }) +
    group('components', 'Components', componentGroup()) +
    group('icons', 'Icons', iconsGroup(catalog), { values: icons.label }) +
    group('charts', 'Charts', chartsGroup(), { values: FROM_THEME }) +
    '</fieldset></form>' +
    '<details class="ns-keys"><summary>Keyboard shortcuts<span class="ns-chevron" aria-hidden="true"></span></summary><dl><div><dt><kbd>R</kbd></dt><dd>Shuffle</dd></div><div><dt><kbd>D</kbd></dt><dd>Light or dark preview</dd></div><div><dt><kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>Z</kbd></dt><dd>Undo</dd></div><div><dt><kbd>Shift</kbd> + <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>Z</kbd></dt><dd>Redo</dd></div></dl><p class="ns-hint">They work when the focus is in the builder, outside a text field.</p></details>' +
    '</section>';

  const stage = '<section class="ns-builder__stage" aria-label="Live preview">' +
    '<div class="ns-builder__toolbar" id="ns-preview" tabindex="-1" role="group" aria-label="Preview settings">' +
    // On a phone the preview comes first, so its toolbar names the choices and opens them.
    `<div class="ns-look"><a class="ns-theme-link" href="#ns-settings" data-choose="theme">${
      thumb(preset)
    }<span><span class="ns-theme-link__label">Theme</span> <strong data-group-values="theme">${
      e(label(preset))
    }</strong></span><span class="ns-chevron" aria-hidden="true"></span></a><a class="ns-look__part" href="#ns-group-color" data-choose="color" title="Color">${
      chip(preset, 'light')
    }<span class="ns-sr-only">Color: <span data-group-values="color">${FROM_THEME}</span></span></a><a class="ns-look__part" href="#ns-group-fonts" data-choose="fonts" title="Fonts"><span aria-hidden="true">Ag</span><span class="ns-sr-only">Fonts: <span data-group-values="fonts">${FROM_THEME}</span></span></a><a class="ns-look__part" href="#ns-group-shape" data-choose="shape" title="Shape"><span class="ns-chip ns-chip--shape" data-shape-chip="corners" aria-hidden="true"></span><span class="ns-sr-only">Shape: <span data-group-values="shape">${FROM_THEME}</span></span></a><a class="ns-look__part" href="#ns-group-icons" data-choose="icons" title="Icons"><span><span class="ns-sr-only">Icons: </span><span data-group-values="icons">${
      e(icons.label)
    }</span></span></a></div>` +
    segmented('screen', 'Preview screen', SCREENS) +
    choiceList('screen', 'Preview screen', SCREENS) +
    segmented('mode', 'Preview scheme', [
      { id: 'light', label: 'Light preview', glyph: 'light' },
      { id: 'dark', label: 'Dark preview', glyph: 'dark' },
    ]) +
    segmented('width', 'Preview width', [
      { id: 'desktop', label: 'Desktop preview', glyph: 'desktop' },
      { id: 'actual', label: '100%' },
      { id: 'phone', label: 'Phone preview', glyph: 'phone' },
    ]) +
    `<a class="ns-icon-button" data-full-page href="${previewSrc}" target="_blank" rel="noopener" aria-label="Open the preview in a new tab" title="Open in a new tab">${
      glyph('open')
    }</a>${copyCommand}</div>` +
    `<div class="ns-builder__window"><iframe class="ns-builder__frame" title="Live Acme preview" data-component-preview data-builder-frame src="${previewSrc}"></iframe></div>${quickSettings}</section>`;

  return {
    url: '/create/',
    title: 'Theme builder',
    layout: 'layouts/base.vto',
    order: 2,
    edit_source: '/design-system/components.page.ts',
    content: previewAssets('builder') +
      '<div class="ns-builder-intro"><h1>Build your theme</h1><p>Choose colors, fonts, shapes, icons and charts. Copy the command or download JSON.</p></div>' +
      `<div class="ns-builder" data-builder data-twin-ignore data-words="${
        e(JSON.stringify(VALUE_WORDS))
      }">${panel}<div class="ns-builder__view">${stage}</div>${
        commandSection(cli, preset)
      }<div class="ns-builder__bar"><p role="status" class="ns-builder__status" data-builder-status data-failed="The builder could not start. Reload this page to try again." data-no-copy="The browser does not allow copying here. The text is selected." data-no-color="The color could not be checked, so the preview does not show it. Reload this page to try again." data-no-code="The code for this choice did not load, so the earlier look is back. Reload this page to try again."></p><a class="ns-button" href="#ns-settings">${
        glyph('settings')
      }<span>Settings</span></a>${undoButton}${copyCommand}</div><p class="ns-sr-only" role="status" data-builder-result></p></div>` +
      `<div class="ns-builder-foot"><details class="ns-files"><summary>All ${presets.length} theme IDs<span class="ns-chevron" aria-hidden="true"></span></summary><p>${
        presets.map((p) => code(p.id)).join(', ')
      }</p></details><p class="ns-foot-links"><a href="/web-layer/how-to/theme-your-app/">Theme your app</a><a href="/design-system/components/">Component references</a><a href="/design-system/token-contract/">Token contract</a></p></div>`,
  };
}
