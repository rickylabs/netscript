import { escapeHtml } from '../../../docs/site/_plugins/escape-html.ts';
import {
  BRAND_CHOICES,
  COMPONENT_STYLES,
  type ComponentCatalog,
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_SCREEN,
  ICON_LIBRARIES,
  PRESET_GROUPS,
  type PresetChoice,
  presetGroup,
  type PresetSwatch,
  SCREENS,
  SCREENS_URL,
} from './catalog.ts';
import { PREVIEW_ASSETS, type ReferencePage } from './render.ts';

const e = escapeHtml;
const code = (value: string): string => `<code>${e(value)}</code>`;

/** Properties of the shipped themes, for a reader who looks for a theme by one of them. */
export const BUILDER_FACETS = [
  { key: 'accent', label: 'Color', words: 'accent' },
  { key: 'gray', label: 'Gray', words: 'base neutral' },
  { key: 'radius', label: 'Corners', words: 'radius rounded' },
  { key: 'density', label: 'Density', words: 'spacing size' },
  { key: 'type', label: 'Fonts', words: 'type typeface' },
] as const;
type FacetKey = typeof BUILDER_FACETS[number]['key'];

const DENSITY_ORDER = ['Dense', 'Compact', 'Comfortable', 'Airy', 'Chunky'];
const DENSITY_GAP: Readonly<Record<string, string>> = {
  Dense: '2px',
  Compact: '3px',
  Comfortable: '5px',
  Airy: '7px',
  Chunky: '5px',
};

/** The value a preset contributes to one facet. */
export function facetValue(preset: PresetChoice, key: FacetKey): string {
  if (key === 'accent') return preset.accent;
  if (key === 'gray') return preset.gray ?? '';
  if (key === 'radius') return preset.radius ?? preset.values['radius-control'] ?? '';
  if (key === 'density') return preset.sourceDensity ?? preset.density;
  const fonts = preset.fonts;
  if (!fonts) return preset.values['font-sans'] ?? '';
  return fonts.heading === fonts.body ? fonts.heading : `${fonts.heading} + ${fonts.body}`;
}

const label = (preset: PresetChoice): string => preset.label ?? preset.id;
const facetLabel = (key: FacetKey, value: string): string =>
  key !== 'radius' ? value : parseFloat(value) >= 999 ? 'Pill' : value === '0px' ? 'Square' : value;

/** Thumbnail colors as inline custom properties; chrome around them uses only theme tokens. */
function swatchStyle(
  swatch: PresetChoice['swatch'],
  keys: readonly (keyof PresetSwatch)[],
): string {
  if (!swatch) return '';
  const short: Record<string, string> = {
    bg: 'bg',
    surface: 'sf',
    fg: 'fg',
    muted: 'mu',
    border: 'bd',
    primary: 'pr',
    primaryFg: 'pf',
    accent: 'ac',
  };
  const vars: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    for (const key of keys) {
      const value = swatch[scheme][key];
      if (Array.isArray(value)) {
        value.forEach((step, index) =>
          vars.push(`--sw-${scheme[0]}-${key === 'chart' ? 'c' : 'g'}${index + 1}:${step}`)
        );
      } else vars.push(`--sw-${scheme[0]}-${short[key]}:${value}`);
    }
  }
  return ` style="${e(vars.join(';'))}"`;
}

const THUMB_KEYS = ['bg', 'surface', 'fg', 'muted', 'border', 'primary', 'chart'] as const;
const thumb = (preset: PresetChoice): string =>
  `<span class="ns-thumb" aria-hidden="true"${
    swatchStyle(preset.swatch, THUMB_KEYS)
  }><span class="ns-thumb__side"></span><span class="ns-thumb__main"><span class="ns-thumb__title"></span><span class="ns-thumb__kpis"><i></i><i></i><i></i></span><span class="ns-thumb__chart"><i></i><i></i><i></i><i></i><i></i></span></span></span>`;

const GLYPHS = {
  undo: 'M8 5 4 9l4 4M4 9h16v9H9',
  redo: 'M16 5l4 4-4 4M20 9H4v9h11',
  shuffle: 'M3 7h4l9 10h5M3 17h4l2.5-2.8M13.5 9.8 16 7h5M18 4l3 3-3 3M18 14l3 3-3 3',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.2 15.2 20 20',
  lock: 'M5 11h14v9H5ZM8 11V4h8v7',
  unlock: 'M5 11h14v9H5ZM8 11V4h8v3',
  copy: 'M9 9h11v11H9ZM5 15H4V4h11v1',
  link: 'M10 8H4v8h6M14 8h6v8h-6M8 12h8',
  check: 'M20 6 9 17l-5-5',
  plus: 'M12 5v14M5 12h14',
  open: 'M14 4h6v6M20 4 10 14M18 14v6H4V6h6',
  terminal: 'M3 4h18v16H3ZM7 9l3 3-3 3M13 15h4',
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
  return `<details class="ns-group" data-group="${key}"${
    options.open ? ' open' : ''
  }><summary><span class="ns-group__title">${title}</span><span class="ns-group__values" data-group-values="${key}">${
    e(options.values ?? '')
  }</span><span class="ns-group__count" data-group-count="${key}">${
    options.count ?? ''
  }</span><span class="ns-chevron" aria-hidden="true"></span></summary><div class="ns-group__body">${body}</div></details>`;
}

const lockButton = (key: string, title: string): string =>
  `<button type="button" class="ns-icon-button ns-lock" data-lock="${key}" aria-pressed="false" aria-label="Lock: ${title}" title="Keep this when the theme changes or on shuffle">${
    glyph('unlock', 'ns-lock__open')
  }${glyph('lock', 'ns-lock__closed')}</button>`;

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
    options.own
      ? `<span class="ns-set__actions"><button type="button" class="ns-icon-button" data-back="${key}" aria-label="${title}: back to the theme" title="Back to the theme" hidden>${
        glyph('undo')
      }</button>${lockButton(key, title)}</span>`
      : ''
  }</div>`;
}

const choices = (key: string, legend: string, body: string): string =>
  `<fieldset class="ns-choices"><legend class="ns-sr-only">${legend}</legend><div class="ns-options ns-options--${key}">${body}</div></fieldset>`;

/** One representative preset per facet value; Studio flavors first, then catalog order. */
function representatives(
  presets: readonly PresetChoice[],
  key: FacetKey,
): Map<string, PresetChoice> {
  const result = new Map<string, PresetChoice>();
  const ordered = [
    ...presets.filter((p) => p.language === 'studio'),
    ...presets.filter((p) => p.language !== 'studio'),
  ];
  for (const preset of ordered) {
    const value = facetValue(preset, key);
    if (value && !result.has(value)) result.set(value, preset);
  }
  const values = [...result.keys()];
  if (key === 'radius') values.sort((a, b) => parseFloat(a) - parseFloat(b));
  if (key === 'density') {
    values.sort((a, b) => DENSITY_ORDER.indexOf(a) - DENSITY_ORDER.indexOf(b));
  }
  if (key === 'type') values.sort((a, b) => a.localeCompare(b));
  return new Map(values.map((value) => [value, result.get(value)!]));
}

function facetOption(key: FacetKey, value: string, preset: PresetChoice, checked: boolean): string {
  const caption = facetLabel(key, value);
  const input = `<input type="radio" name="${key}" value="${e(value)}" data-label="${e(caption)}"${
    checked ? ' checked' : ''
  }>`;
  if (key === 'type') {
    // Family names, not glyph samples: the preview loads only the fonts of the chosen theme.
    const fonts = preset.fonts;
    const detail = !fonts ? '' : fonts.heading === fonts.body ? 'One family' : `with ${fonts.body}`;
    return `<label class="ns-option ns-option--type" data-option>${input}<span class="ns-option__text"><strong>${
      e(fonts?.heading ?? value)
    }</strong><small>${e(detail)}</small></span></label>`;
  }
  let visual = '';
  if (key === 'accent') {
    visual = `<span class="ns-swatch"${swatchStyle(preset.swatch, ['primary'])}></span>`;
  } else if (key === 'gray') {
    visual = `<span class="ns-ramp"${
      swatchStyle(preset.swatch, ['gray'])
    }><i></i><i></i><i></i><i></i></span>`;
  } else if (key === 'radius') {
    visual = `<span class="ns-corner" style="--corner:${e(value)}"></span>`;
  } else {
    visual = `<span class="ns-density" style="--gap:${DENSITY_GAP[value] ?? '4px'}"${
      value === 'Chunky' ? ' data-chunky' : ''
    }><i></i><i></i><i></i></span>`;
  }
  return `<label class="ns-option ns-option--${key}" data-option>${input}${visual}<span class="ns-option__text">${
    e(caption)
  }</span></label>`;
}

/** Settings of the theme code that a reader can change one by one, by group. */
export const SETTING_GROUPS = {
  color: ['primary', 'primary-dark'],
  details: ['icons'],
} as const;

const FROM_THEME = 'From the theme';

function themeGroup(presets: readonly PresetChoice[], current: PresetChoice): string {
  const card = (preset: PresetChoice): string =>
    `<label class="ns-theme-card" data-option><input type="radio" name="theme" value="${
      e(preset.id)
    }"${preset.id === current.id ? ' checked' : ''} data-code="${e(preset.code)}" data-label="${
      e(label(preset))
    }" data-language="${e(preset.language)}" data-words="${
      e(`${label(preset)} ${preset.id} ${preset.accent}`)
    }"${
      preset.swatch
        ? ` data-primary="${e(preset.swatch.light.primary)}" data-primary-dark="${
          e(preset.swatch.dark.primary)
        }"`
        : ''
    }${BUILDER_FACETS.map(({ key }) => ` data-${key}="${e(facetValue(preset, key))}"`).join('')}>${
      thumb(preset)
    }<span class="ns-theme-card__name">${
      e(label(preset)).replace(/^Studio /, '<span class="ns-sr-only">$&</span>')
    }</span></label>`;
  const groups = PRESET_GROUPS.map(({ id, label: title }) => ({
    title,
    cards: presets.filter((p) => (p.group ?? presetGroup(p.id, p.language)) === id),
  })).filter(({ cards }) => cards.length);
  const [first, ...others] = groups;
  const more = others.reduce((sum, { cards }) => sum + cards.length, 0);
  const facets = BUILDER_FACETS.map(({ key, label: title, words }) => {
    const value = facetValue(current, key);
    const options = [...representatives(presets, key)].map(([option, preset]) =>
      facetOption(key, option, preset, option === value)
    ).join('');
    return setting(key, title, facetLabel(key, value), choices(key, title, options), { words });
  }).join('');
  return '<div class="ns-set ns-set--theme" data-setting="theme" data-words="Theme preset style start"><fieldset class="ns-choices"><legend class="ns-sr-only">Theme</legend>' +
    `<p class="ns-caption">${first.title}</p><div class="ns-theme-grid">${
      first.cards.map(card).join('')
    }${
      more
        ? `<button type="button" class="ns-theme-card ns-theme-more" data-more-themes aria-expanded="false" aria-controls="ns-more-themes"><span class="ns-thumb" aria-hidden="true">+${more}</span><span class="ns-theme-card__name" data-more-label data-all="All themes">All themes</span></button>`
        : ''
    }</div><div class="ns-more-themes" id="ns-more-themes" hidden>${
      others.map(({ title, cards }) =>
        `<div data-option-group><p class="ns-caption">${title}</p><div class="ns-theme-grid">${
          cards.map(card).join('')
        }</div></div>`
      ).join('')
    }</div></fieldset></div>` +
    `<details class="ns-facets" data-facets><summary>Find a theme by color, corners or font<span class="ns-chevron" aria-hidden="true"></span></summary><p class="ns-caption">A choice selects the closest theme with that value.</p>${facets}</details>`;
}

function colorGroup(preset: PresetChoice): string {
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
      `<div class="ns-color">${body}<div class="ns-color__row"><input type="color" data-color-picker="${key}" aria-label="${title}: color picker" value="${color}"><input type="text" data-color-field="${key}" aria-label="${title}: color value" aria-describedby="ns-${key}-message ns-${key}-hint" maxlength="128" autocomplete="off" spellcheck="false" placeholder="Hex, OKLCH or a name"></div><p class="ns-color__message" data-tone="error" id="ns-${key}-message" role="status" data-color-message="${key}"></p><dl class="ns-parts" data-color-parts="${scheme}"></dl><p class="ns-hint" id="ns-${key}-hint">${hint}</p></div>`,
      {
        own: true,
        words: 'color accent primary buttons links hex oklch contrast readable',
        visual: `<span class="ns-chip" data-color-chip="${key}" style="--chip:${color}"></span>`,
      },
    );
  };
  const swatches = BRAND_CHOICES.map(({ label: name, color }) =>
    `<label class="ns-tile" data-option title="${name}"><input type="radio" name="primary" value="${color}" data-label="${name}" data-words="${name}"><span class="ns-chip" style="--chip:${color}"></span><span class="ns-sr-only">${name}</span></label>`
  ).join('');
  return field(
    'primary',
    'Brand',
    'light',
    choices('brand', 'Brand color', swatches),
    'Buttons keep your color. Text, links and the focus ring use the closest shade that is readable on every surface of the theme.',
  ) +
    field(
      'primary-dark',
      'Brand in dark mode',
      'dark',
      '',
      'Without a value, dark mode uses your brand color. It uses a lighter shade when that color has too little contrast on a dark page.',
    ) +
    `<details class="ns-pairs" data-pairs data-failed="The colors could not be checked. Reload this page to try again."><summary>${
      glyph('check')
    }<span data-pairs-title data-readable="All colors readable" data-unchecked="Your color could not be checked">All colors readable</span><span class="ns-pairs__more">Show all pairs</span></summary><div data-pairs-body role="region" aria-label="Contrast of all pairs"></div></details>`;
}

function detailsGroup(catalog: ComponentCatalog, current: string): string {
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
  return setting('icons', 'Icons', current, choices('icons', 'Icon set', options), {
    own: true,
    words: 'glyphs library',
  });
}

const segmented = (
  name: string,
  legend: string,
  items: readonly { id: string; label: string }[],
): string =>
  `<fieldset class="ns-seg" data-seg="${name}" data-builder-lock disabled><legend class="ns-sr-only">${legend}</legend>${
    items.map((item, index) =>
      `<label><input type="radio" name="${name}" value="${item.id}"${
        index === 0 ? ' checked' : ''
      }><span>${e(item.label)}</span></label>`
    ).join('')
  }</fieldset>`;

const copyButton = (kind: string, title: string, className = ''): string =>
  `<button type="button" class="ns-button${
    className && ' ' + className
  }" data-copy="${kind}" data-builder-lock disabled>${
    glyph(kind === 'link' ? 'link' : 'copy')
  }<span data-copy-label>${title}</span></button>`;

/** Mark the words of a command that change with the theme, so that each stays on one line. */
const written = (value: string): string =>
  e(value).replaceAll(/ns2_[\w.-]+/g, '<span data-written-code>$&</span>')
    .replaceAll(/fresh-ui-theme-[\w-]+/g, '<span data-written-skill>$&</span>');

/** What a reader does with the theme: a new app, an existing app or a task for a coding agent. */
function commandSection(cli: string, preset: PresetChoice): string {
  const block = (kind: string, title: string, value: string): string =>
    `<div class="ns-terminal" data-code-block><div class="ns-terminal__head">${
      glyph('terminal')
    }<span>${title}</span><button type="button" class="ns-icon-button" data-copy="${kind}" aria-label="Copy: ${title}" title="Copy" data-builder-lock disabled>${
      glyph('copy')
    }</button></div><pre><code data-preset-command="${kind}">${written(value)}</code></pre></div>`;
  const create = `${cli} init my-app --from shop --yes --preset ${preset.code}`;
  const apply = `${cli} ui:apply --preset ${preset.code}`;
  const guide = (file: string): string =>
    `apps/my-app-web/.agents/skills/fresh-ui-theme-${preset.id}/${file}`;
  return '<section class="ns-builder__output" id="ns-command" aria-labelledby="ns-command-title">' +
    `<div class="ns-out-head"><h2 id="ns-command-title" tabindex="-1">Command</h2>${
      segmented('use', 'Use the theme in', [
        { id: 'new', label: 'New app' },
        { id: 'existing', label: 'Existing app' },
        { id: 'agent', label: 'Agent' },
      ])
    }</div>` +
    '<div data-command-for="new">' + block('new', 'Terminal', create) +
    '<p class="ns-out-note">You need Deno, but no installed CLI. The command creates the shop starter. Leave out <code>--from shop</code> for an app without it.</p></div>' +
    '<div data-command-for="existing">' +
    block('existing', 'Terminal, in the folder of your web app', apply) +
    '<details class="ns-files"><summary>Files that the command writes<span class="ns-chevron" aria-hidden="true"></span></summary><ul>' +
    '<li><code>assets/tokens.css</code><span>and the files made from it: <code>theme-bridge.css</code>, <code>tokens.json</code>, <code>fonts.json</code>, <code>theme-preset.json</code>, <code>guest-tokens.css</code> and <code>mcp-ui-styles.json</code></span></li>' +
    `<li><code>tokens.config.json</code><span><code data-written-preset>"preset": "${
      e(preset.id)
    }"</code></span></li>` +
    `<li><code>components.json</code><span><code data-written-config>"style": "${
      COMPONENT_STYLES[0].id
    }"</code></span></li>` +
    `<li><code>.agents/skills/<span data-written-skill>fresh-ui-theme-${
      e(preset.id)
    }</span>/</code><span>the design rules of the theme: <code>DESIGN.md</code> and <code>SKILL.md</code></span></li>` +
    '</ul><p class="ns-out-note">Your components and <code>tokens/semantic.tokens.json</code> stay as they are.</p></details>' +
    '<details class="ns-files"><summary>Run it as a task<span class="ns-chevron" aria-hidden="true"></span></summary>' +
    block(
      'task',
      'deno.json',
      `{\n  "tasks": {\n    "theme": "${apply}"\n  }\n}`,
    ) + '<p class="ns-out-note">Then run <code>deno task theme</code>.</p></details></div>' +
    '<div data-command-for="agent">' +
    block(
      'agent',
      'Prompt for a coding agent',
      `Create a NetScript app with this command:\n${create}\nBefore you change a page, read ${
        guide('DESIGN.md')
      } and ${guide('SKILL.md')}.`,
    ) + '</div>' +
    '<div class="ns-code"><label for="ns-preset-code">Theme code</label>' +
    `<textarea id="ns-preset-code" data-preset-code readonly rows="1" spellcheck="false">${
      e(preset.code)
    }</textarea><span class="ns-code__actions">${copyButton('code', 'Copy code')}${
      copyButton('link', 'Copy link')
    }</span></div>` +
    `<p class="ns-out-note">The code names the theme and each setting that you changed. Run <code>netscript ui:preset read</code> in an app to get its code.</p>` +
    '<p class="ns-out-note" data-icon-note hidden>To use the icon set, wrap your layout in <code data-icon-provider>&lt;IconProvider iconSet={ICON_SETS.lucide}&gt;</code> from <code>@netscript/fresh-ui/primitives</code>.</p>' +
    '<p class="ns-out-note"><code>--minimum-dependency-age=0</code> lets Deno install a version that was published in the last 24 hours.</p>' +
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
  const shuffleButton =
    `<button type="button" class="ns-button" data-shuffle aria-keyshortcuts="R" data-builder-lock disabled>${
      glyph('shuffle')
    }<span>Shuffle</span></button>`;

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
    }">Reset</button><button type="button" class="ns-button ns-panel-head__code" data-open-code aria-expanded="false" aria-controls="ns-open-code">Open a code</button>${shuffleButton}</div>` +
    '<form class="ns-import" id="ns-open-code" data-preset-import hidden><label for="ns-preset-import">Theme code, shared link or theme id</label><div class="ns-import__row"><input id="ns-preset-import" name="preset" autocomplete="off" spellcheck="false" required aria-describedby="ns-import-message" placeholder="ns2_studio-cloud"><button type="submit" class="ns-button">Open</button></div><p id="ns-import-message" role="status" data-import-message></p></form>' +
    `<div class="ns-find">${
      glyph('search')
    }<input type="search" data-find aria-label="Find a setting" placeholder="Find a setting" autocomplete="off" spellcheck="false"></div><p class="ns-find__result" role="status" data-find-result></p>` +
    '<form data-builder-controls aria-label="Settings"><fieldset class="ns-builder__fields" data-builder-lock disabled><legend class="ns-sr-only">Settings</legend>' +
    '<div class="ns-group-frame">' + lockButton('theme', 'Theme') +
    group('theme', 'Start from', themeGroup(presets, preset), {
      open: true,
      values: label(preset),
      count: `${presets.length} themes`,
    }) + '</div>' +
    group('color', 'Color', colorGroup(preset), { open: true, values: FROM_THEME }) +
    group('details', 'Details', detailsGroup(catalog, icons.label), { values: icons.label }) +
    '</fieldset></form>' +
    '<details class="ns-keys"><summary>Keyboard shortcuts</summary><dl><div><dt><kbd>R</kbd></dt><dd>Shuffle</dd></div><div><dt><kbd>D</kbd></dt><dd>Light or dark preview</dd></div><div><dt><kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>Z</kbd></dt><dd>Undo</dd></div><div><dt><kbd>Shift</kbd> + <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>Z</kbd></dt><dd>Redo</dd></div></dl><p class="ns-hint">They work when the focus is in the builder, outside a text field.</p></details>' +
    '</section>';

  const stage = '<section class="ns-builder__stage" aria-label="Live preview">' +
    '<div class="ns-builder__toolbar" id="ns-preview" tabindex="-1" role="group" aria-label="Preview settings">' +
    segmented('screen', 'Preview screen', SCREENS) +
    segmented('scheme', 'Preview scheme', [
      { id: 'light', label: 'Light' },
      { id: 'dark', label: 'Dark' },
    ]) +
    segmented('width', 'Preview width', [
      { id: 'desktop', label: 'Desktop' },
      { id: 'phone', label: 'Phone' },
    ]) +
    `<a class="ns-icon-button" data-full-page href="${previewSrc}" target="_blank" rel="noopener" aria-label="Open the preview in a new tab" title="Open in a new tab">${
      glyph('open')
    }</a>${copyButton('command', 'Copy command', 'ns-button--primary')}</div>` +
    '<p role="status" class="ns-builder__status" data-builder-status data-failed="The builder could not start. Reload this page to try again." data-no-copy="The browser does not allow copying here. The text is selected." data-no-color=" The preview does not show your color."></p>' +
    `<div class="ns-builder__window"><iframe class="ns-builder__frame" title="Live Acme preview" data-component-preview data-builder-frame src="${previewSrc}"></iframe></div></section>`;

  return {
    url: '/create/',
    title: 'Theme builder',
    layout: 'layouts/base.vto',
    order: 2,
    edit_source: '/design-system/components.page.ts',
    content: PREVIEW_ASSETS +
      `<div class="ns-builder-intro"><h1>Build your theme</h1><p>Start from one of ${presets.length} themes, then set your brand color and icons. The preview shows Acme, a sample shop built from Fresh UI components. One command creates an app with the theme.</p></div>` +
      `<div class="ns-builder" data-builder data-twin-ignore>${panel}<div class="ns-builder__view">${stage}</div>${
        commandSection(cli, preset)
      }<div class="ns-builder__bar">${shuffleButton}${undoButton}${
        copyButton('command', 'Copy command', 'ns-button--primary')
      }</div><p class="ns-sr-only" role="status" data-builder-result></p></div>` +
      `<p class="ns-builder-foot">The builder offers all ${presets.length} shipped themes: ${
        presets.map((p) => code(p.id)).join(', ')
      }. Apply one with <code>netscript ui:apply --preset &lt;theme&gt;</code>; <a href="/web-layer/how-to/theme-your-app/">Theme your app</a> covers the details.</p>` +
      '<p class="ns-builder-foot"><a href="/design-system/components/">Explore component references</a></p><p class="ns-builder-foot"><a href="/design-system/token-contract/">Read the token contract</a></p>',
  };
}
