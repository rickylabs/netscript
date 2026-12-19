import { escapeHtml } from '../../../docs/site/_plugins/escape-html.ts';
import {
  COMPONENT_ROOT,
  COMPONENT_STYLES,
  type ComponentCatalog,
  type ComponentPage,
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_SCREEN,
  ICON_LIBRARIES,
  PRESET_GROUPS,
  type PresetChoice,
  presetGroup,
  type PresetSwatch,
  PREVIEW_ROOT,
  SCREENS,
  SCREENS_URL,
} from './catalog.ts';

export interface ReferencePage {
  url: string;
  title: string;
  layout: string;
  content: string;
  order: number;
  edit_source: string;
}

const e = escapeHtml;
const code = (value: string): string => `<code>${e(value)}</code>`;
const fence = (value: string, language: string): string =>
  `<pre><code class="language-${language}">${e(value)}</code></pre>`;
const heading = (title: string): string =>
  `<h2 id="${title.toLowerCase().replaceAll(' ', '-')}">${title}</h2>`;
const assets =
  `<link rel="stylesheet" href="${PREVIEW_ROOT}docs.css"><script type="module" src="${PREVIEW_ROOT}js/builder.js"></script>`;

function preview(name: string): string {
  return `<p><a href="${PREVIEW_ROOT}preview/?component=${
    e(name)
  }&amp;theme=${DEFAULT_PRESET}">Open live ${
    e(name)
  } preview</a></p><iframe class="ns-component-preview" title="Live ${
    e(name)
  } preview" data-component-preview data-component="${
    e(name)
  }" data-preview-url="${PREVIEW_ROOT}preview/" src="${PREVIEW_ROOT}preview/?component=${
    e(name)
  }&amp;theme=${DEFAULT_PRESET}"></iframe>`;
}

function propTable(page: ComponentPage): string {
  if (!page.props.length) {
    return '<p>No locally declared props; see the implementation source for native pass-through attributes.</p>';
  }
  return '<div class="ns-api-table-wrap"><table><thead><tr><th>Owner</th><th>Prop</th><th>Type</th><th>Optional</th><th>Description</th></tr></thead><tbody>' +
    page.props.map((prop) =>
      `<tr><td>${code(prop.owner)}</td><td>${code(prop.name)}</td><td>${code(prop.type)}</td><td>${
        prop.optional ? 'Yes' : 'No'
      }</td><td>${e(prop.description)}</td></tr>`
    ).join('') + '</tbody></table></div>';
}

function componentContent(page: ComponentPage, catalog: ComponentCatalog): string {
  const contract = page.contract;
  const context =
    `const [value, setValue] = useState('standard');\nconst [open, setOpen] = useState(false);\nconst [notice, report] = useState('');\n`;
  const imports = catalog.components.filter((candidate) =>
    new RegExp(`<${candidate.symbol}(?:[.\\s/>])`).test(page.example)
  ).map((p) => p.importStatement).filter(Boolean).join('\n');
  const usage =
    `import { useState } from 'preact/hooks';\n${imports}\n\nexport function Example() {\n${
      context.split('\n').filter(Boolean).map((line) => `  ${line}`).join('\n')
    }\n  return (<><div>${page.example}</div><p role="status">{notice}</p></>);\n}`;
  return assets + `<h1>${e(page.symbol)}</h1><p>${e(page.description)}</p>` +
    `<p><a href="${COMPONENT_ROOT}">All components</a> · <a href="/create/">Theme builder</a> · <a href="https://github.com/rickylabs/netscript/blob/main/${page.source}">Implementation source</a></p>` +
    heading('Live preview') + preview(page.name) +
    (page.name.startsWith('desktop-')
      ? '<p>Native actions require a desktop host. This browser preview shows the shipped surface with host actions disabled.</p>'
      : '') +
    (page.name === 'mcp-ui-widget'
      ? '<p>The example frame is static. Connect a resolved host widget URL in your application.</p>'
      : '') +
    heading('Install') + fence(`netscript ui:add ${page.name}`, 'bash') +
    heading('Usage and examples') +
    '<p>The preview runs this JSX with the installed components. Import any composed primitives from your UI directory.</p>' +
    fence(usage, 'tsx') +
    heading('Props') +
    '<p>Generated from native <code>deno doc --json --private</code> over the shipped implementation. Compound component props retain their owning interface; native attributes pass through where declared.</p>' +
    propTable(page) +
    (page.signatures.length ? fence(page.signatures.join('\n'), 'typescript') : '') +
    heading('Keyboard') +
    (contract?.keyboard.length
      ? '<div class="ns-api-table-wrap"><table><thead><tr><th>Key</th><th>Action</th></tr></thead><tbody>' +
        contract.keyboard.map((key) =>
          `<tr><td>${code(key.key)}</td><td>${e(key.action)}</td></tr>`
        ).join('') + '</tbody></table></div>'
      : `<p>${
        contract
          ? 'Presentation component; no component-specific keyboard interactions.'
          : 'No S3 keyboard contract is registered for this item. Native controls retain browser keyboard behavior.'
      }</p>`) +
    heading('Tokens') +
    (contract
      ? `<p>Semantic contract roles: ${contract.tokenRoles.map(code).join(', ')}.</p>`
      : '<p>No S3 token contract is registered for this item.</p>') +
    `<p>CSS custom properties referenced directly: ${
      page.cssTokens.map(code).join(', ') || 'Composed primitives supply their own tokens'
    }.</p>` +
    heading('Contract and compatibility') +
    (contract
      ? `<p>Accessibility pattern: ${(contract.apg.startsWith('https:')
        ? '<a href="' + e(contract.apg) + '">WAI-ARIA guidance</a>'
        : e(contract.apg))}</p><ul>${
        contract.notes.map((note) => `<li>${e(note)}</li>`).join('')
      }</ul>` +
        '<p>Design contract values marked planned are not implementation props. The props above describe what ships today.</p>'
      : '<p>This registry item ships without an S3 entry. Implementation prop documentation is authoritative.</p>');
}

/** All references are discovered from the catalog; no manual component page inventory. */
export function referencePages(catalog: ComponentCatalog): ReferencePage[] {
  const pages: ReferencePage[] = [{
    url: COMPONENT_ROOT,
    title: 'Components',
    layout: 'layouts/base.vto',
    order: 3,
    edit_source: '/design-system/components.page.ts',
    content:
      `<h1>Components</h1><p>Live Fresh UI references generated from the registry, implementation types and S3 contracts. <a href="/create/">Build a theme</a> to preview a complete workspace.</p><ul class="ns-component-index">` +
      catalog.components.map((page) =>
        `<li><a href="${COMPONENT_ROOT}${page.name}/">${e(page.symbol)}</a></li>`
      ).join('') + '</ul>',
  }];
  for (const page of catalog.components) {
    pages.push({
      url: `${COMPONENT_ROOT}${page.name}/`,
      title: page.symbol,
      layout: 'layouts/base.vto',
      order: 0,
      edit_source: '/design-system/components.page.ts',
      content: componentContent(page, catalog),
    });
  }
  return pages;
}

/** Builder facets, in panel order. Each maps to one property of a shipped preset. */
export const BUILDER_FACETS = [
  { key: 'accent', label: 'Accent' },
  { key: 'gray', label: 'Base gray' },
  { key: 'radius', label: 'Radius' },
  { key: 'density', label: 'Density' },
  { key: 'type', label: 'Type' },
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
const radiusLabel = (value: string): string =>
  parseFloat(value) >= 999 ? 'Pill' : value === '0px' ? 'Square' : value;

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
const thumb = (preset: PresetChoice, extra = ''): string =>
  `<span class="ns-thumb${extra}" aria-hidden="true"${
    swatchStyle(preset.swatch, THUMB_KEYS)
  }><span class="ns-thumb__side"></span><span class="ns-thumb__main"><span class="ns-thumb__title"></span><span class="ns-thumb__kpis"><i></i><i></i><i></i></span><span class="ns-thumb__chart"><i></i><i></i><i></i><i></i><i></i></span></span></span>`;

function picker(
  key: string,
  title: string,
  current: string,
  body: string,
  options: { open?: boolean; visual?: string } = {},
): string {
  return `<details class="ns-pick" name="ns-pick" data-pick="${key}"${
    options.open ? ' open' : ''
  }><summary><span class="ns-pick__label">${title}</span><span class="ns-pick__value">${
    options.visual ?? ''
  }<span data-current="${key}">${
    e(current)
  }</span></span><span class="ns-pick__chevron" aria-hidden="true"></span></summary><div class="ns-pick__body">${body}</div></details>`;
}

const group = (legend: string, body: string, hidden = false): string =>
  `<fieldset class="ns-pick__group"><legend${
    hidden ? ' class="ns-sr-only"' : ''
  }>${legend}</legend>${body}</fieldset>`;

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
  const caption = key === 'radius' ? radiusLabel(value) : value;
  const input = `<input type="radio" name="${key}" value="${e(value)}" data-label="${e(caption)}"${
    checked ? ' checked' : ''
  }>`;
  if (key === 'type') {
    // Family names, not glyph samples: the preview loads only the fonts of the chosen theme.
    const fonts = preset.fonts;
    const detail = !fonts ? '' : fonts.heading === fonts.body ? 'One family' : `with ${fonts.body}`;
    return `<label class="ns-option ns-option--type">${input}<span class="ns-option__text"><strong>${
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
  return `<label class="ns-option ns-option--${key}">${input}${visual}<span class="ns-option__text">${
    e(caption)
  }</span></label>`;
}

/** The builder: a fixed control panel, a live Northwind preview and the preset output. */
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

  const themeCards = PRESET_GROUPS.map(({ id, label: legend }) => {
    const cards = presets.filter((p) => (p.group ?? presetGroup(p.id, p.language)) === id);
    if (!cards.length) return '';
    return group(
      legend,
      '<div class="ns-theme-grid">' + cards.map((p) =>
        `<label class="ns-theme-card"><input type="radio" name="theme" value="${e(p.id)}"${
          p.id === DEFAULT_PRESET ? ' checked' : ''
        } data-code="${e(p.code)}" data-label="${e(label(p))}" data-language="${e(p.language)}"${
          p.swatch
            ? ` data-primary="${e(p.swatch.light.primary)}" data-primary-dark="${
              e(p.swatch.dark.primary)
            }"`
            : ''
        }${
          BUILDER_FACETS.map(({ key }) => ` data-${key}="${e(facetValue(p, key))}"`).join('')
        }>${thumb(p)}<span class="ns-theme-card__text"><strong>${e(label(p))}</strong><small>${
          e(p.accent)
        } · ${e(facetValue(p, 'density'))}</small></span></label>`
      ).join('') + '</div>',
    );
  }).join('');

  const facetPickers = BUILDER_FACETS.map(({ key, label: title }) => {
    const values = representatives(presets, key);
    const current = facetValue(preset, key);
    const options = [...values].map(([value, rep]) =>
      facetOption(key, value, rep, value === current)
    ).join('');
    return picker(
      key,
      title,
      key === 'radius' ? radiusLabel(current) : current,
      group(title, `<div class="ns-options ns-options--${key}">${options}</div>`, true) +
        '<p class="ns-pick__hint">Picks the closest shipped preset with this value.</p>',
    );
  }).join('');

  const iconOptions = ICON_LIBRARIES.map((set) =>
    `<label class="ns-option ns-option--icons"><input type="radio" name="icons" value="${set.id}"${
      set.id === DEFAULT_ICON_LIBRARY ? ' checked' : ''
    } data-label="${e(set.label)}"><span class="ns-glyphs" aria-hidden="true">${
      (catalog.icons?.[set.id] ?? []).join('')
    }</span><span class="ns-option__text"><strong>${e(set.label)}</strong><small>${
      e(set.detail)
    }</small></span></label>`
  ).join('');

  const colorField = (key: string, title: string, placeholder: string) =>
    `<div class="ns-brand"><label for="ns-brand-${key}">${title}</label><div class="ns-brand__row"><input type="color" data-brand-swatch="${key}" aria-label="Choose: ${title}" value="${
      e(preset.swatch?.[key === 'primary' ? 'light' : 'dark'].primary ?? '#000000')
    }"><input type="text" id="ns-brand-${key}" data-brand-color="${key}" aria-describedby="ns-brand-hint" maxlength="128" autocomplete="off" spellcheck="false" placeholder="${placeholder}"></div></div>`;

  const style = COMPONENT_STYLES[0];
  const panel =
    '<form class="ns-builder__panel" data-builder-controls aria-label="Theme settings">' +
    '<fieldset class="ns-builder__fields" data-builder-lock disabled><legend class="ns-sr-only">Theme settings</legend>' +
    picker('theme', 'Theme', label(preset), themeCards, {
      open: true,
      visual: thumb(preset, ' ns-thumb--mini').replace(
        '<span class="ns-thumb',
        '<span data-current-thumb class="ns-thumb',
      ),
    }) +
    picker(
      'brand',
      'Your color',
      'From the theme',
      colorField('primary', 'Primary color', '#0b5fff') +
        colorField('primaryDark', 'Color in dark mode', 'Automatic') +
        '<p class="ns-pick__hint" id="ns-brand-hint">Enter a hex code, a color name or a value like oklch(55% 0.19 260). Buttons keep this color. Dark mode makes it lighter only if it is hard to see there, unless you set one for it.</p>' +
        '<button type="button" data-brand-reset hidden>Use the colors of the theme</button>' +
        '<div class="ns-brand__result" role="status"><p id="ns-brand-message" data-brand-message data-failed="Your color could not be checked, so the preview does not show it. Reload this page to try again."></p><p data-brand-note hidden>With your color, these parts would have too little contrast. They use these shades instead.</p><ul data-brand-shades></ul></div>',
    ) +
    facetPickers +
    picker(
      'icons',
      'Icons',
      icons.label,
      group('Icon library', `<div class="ns-options ns-options--icons">${iconOptions}</div>`, true),
    ) +
    picker(
      'style',
      'Component style',
      style.label,
      group(
        'Component style',
        `<label class="ns-option ns-option--style"><input type="radio" name="style" value="${style.id}" checked><span class="ns-option__text"><strong>${style.label}</strong><small>Square controls, hairline borders, quiet chrome.</small></span></label>`,
        true,
      ) +
        '<div class="ns-coming" role="note"><strong>More styles are coming</strong><p>A component style reshapes control anatomy, borders and states across every component. New styles appear here as they ship in the registry.</p></div>',
    ) +
    picker(
      'menu',
      'Menu',
      'From the theme',
      '<div class="ns-coming" role="note"><strong>Coming with the component styles</strong><p>Menus, popovers and the command palette use each theme’s own treatment for now. A separate menu picker arrives with the next component style.</p></div>',
    ) +
    '</fieldset></form>';

  const segmented = (
    name: string,
    legend: string,
    items: readonly { id: string; label: string }[],
  ) =>
    `<fieldset class="ns-seg" data-builder-lock disabled><legend class="ns-sr-only">${legend}</legend>${
      items.map((item, index) =>
        `<label><input type="radio" name="${name}" value="${item.id}"${
          index === 0 ? ' checked' : ''
        }><span>${e(item.label)}</span></label>`
      ).join('')
    }</fieldset>`;

  const stage = '<section class="ns-builder__stage" aria-label="Live preview">' +
    '<div class="ns-builder__toolbar">' +
    segmented('screen', 'Preview screen', SCREENS) +
    segmented('scheme', 'Preview scheme', [{ id: 'light', label: 'Light' }, {
      id: 'dark',
      label: 'Dark',
    }]) +
    `<a class="ns-builder__full" data-full-page href="${previewSrc}" target="_blank" rel="noopener">Full page<span aria-hidden="true"> ↗</span></a></div>` +
    `<div class="ns-builder__window"><iframe class="ns-builder__frame" title="Live Northwind preview" data-component-preview data-builder-frame src="${previewSrc}"></iframe></div></section>`;

  const command = (kind: string, title: string, value: string, note = '') =>
    `<div class="ns-out-command"><div class="ns-out-command__head"><h3>${title}</h3><button type="button" class="ns-copy" data-copy="${kind}" aria-label="Copy command: ${title}">Copy</button></div>${note}<div class="ns-out-code"><code data-preset-command="${kind}">${
      e(value)
    }</code></div></div>`;
  const taskSnippet = (code: string) =>
    `{\n  "tasks": {\n    "theme": "${cli} ui:apply --preset ${code}"\n  }\n}`;

  const diffRows = [
    { key: 'theme', title: 'Theme', value: label(preset) },
    { key: 'brand', title: 'Your color', value: 'From the theme' },
    ...BUILDER_FACETS.map(({ key, label: title }) => ({
      key,
      title,
      value: key === 'radius' ? radiusLabel(facetValue(preset, key)) : facetValue(preset, key),
    })),
    { key: 'icons', title: 'Icons', value: icons.label },
  ];

  const output = '<section class="ns-builder__output" aria-labelledby="use-this-theme">' +
    '<div class="ns-out-head"><h2 id="use-this-theme">Use this theme</h2><p>The commands need Deno. They do not need an installed CLI.</p></div>' +
    '<div class="ns-out-grid"><div class="ns-out-card">' +
    command(
      'starter',
      'Create the order starter',
      `${cli} init my-app --from showcase --preset ${preset.code} --yes`,
    ) +
    command(
      'init',
      'Create an app without the starter',
      `${cli} init my-app --preset ${preset.code} --yes`,
    ) +
    command('ui:apply', 'Change an existing app', `${cli} ui:apply --preset ${preset.code}`) +
    '<div class="ns-out-command"><div class="ns-out-command__head"><h3><label for="ns-preset-code">Theme code</label></h3><span class="ns-out-actions"><button type="button" class="ns-copy" data-copy="code">Copy code</button><button type="button" class="ns-copy" data-copy="link">Copy share link</button></span></div>' +
    `<textarea id="ns-preset-code" data-preset-code readonly rows="2" spellcheck="false">${
      e(preset.code)
    }</textarea><p>The code holds the theme, your colors and the icon set. Run <code>netscript ui:preset read</code> in an app to get its code.</p></div>` +
    command(
      'task',
      'deno task',
      taskSnippet(preset.code),
      '<p>Add the task to <code>deno.json</code>, then run <code>deno task theme</code>.</p>',
    ) +
    '<p class="ns-out-note"><code>--minimum-dependency-age=0</code> lets Deno install a version that was published in the last 24 hours.</p>' +
    '</div><div class="ns-out-card ns-out-card--diff">' +
    `<h3>What changes</h3><p data-diff-summary>Same values as the default, ${
      e(label(preset))
    }.</p>` +
    '<dl class="ns-diff">' +
    diffRows.map((row) =>
      `<div data-diff-row="${row.key}"><dt>${row.title}</dt><dd><span class="ns-diff__from" data-diff-from>${
        e(row.value)
      }</span><span class="ns-diff__arrow" aria-hidden="true">→</span><span class="ns-diff__to" data-diff-to>${
        e(row.value)
      }</span></dd></div>`
    ).join('') + '</dl>' +
    '<h4>Files <code>ui:apply</code> writes</h4><ul class="ns-files">' +
    '<li><code>assets/tokens.css</code><span>and the files made from it: <code>theme-bridge.css</code>, <code>tokens.json</code>, <code>fonts.json</code>, <code>theme-preset.json</code>, <code>guest-tokens.css</code> and <code>mcp-ui-styles.json</code></span></li>' +
    `<li><code>tokens.config.json</code><span><code data-diff-preset>"preset": "${DEFAULT_PRESET}"</code></span></li>` +
    `<li><code data-diff-skill>.agents/skills/fresh-ui-theme-${DEFAULT_PRESET}/</code><span>the theme’s <code>DESIGN.md</code> and <code>SKILL.md</code></span></li>` +
    `<li><code>components.json</code><span><code data-diff-config>"style": "${style.id}"</code></span></li>` +
    '</ul><p class="ns-out-note">Your components and <code>tokens/semantic.tokens.json</code> stay as they are.</p>' +
    '<p class="ns-out-note" data-icon-note hidden>Wrap your layout in <code data-icon-provider>&lt;IconProvider iconSet={ICON_SETS.lucide}&gt;</code> from <code>@netscript/fresh-ui/primitives</code> to render the chosen glyphs.</p>' +
    '</div></div>' +
    '<form class="ns-import" data-preset-import><label for="ns-preset-import">Open a theme code or shared link</label><div class="ns-import__row"><input id="ns-preset-import" name="preset" autocomplete="off" spellcheck="false" required aria-describedby="ns-import-message" placeholder="ns2_… or https://…?preset=ns2_…" /><button type="submit">Open code</button></div><p id="ns-import-message" role="status" data-import-message></p></form>' +
    '<p role="status" class="ns-builder__status" data-builder-status data-failed="The builder could not start. Reload this page to try again." data-no-copy="Copy is unavailable here. Select the text and copy it." data-no-color=" The preview does not show your color."></p>' +
    '<noscript><p>Enable JavaScript to change the preview and make another theme code. The code above is Studio Utility.</p></noscript>' +
    '</section>';

  return {
    url: '/create/',
    title: 'Theme builder',
    layout: 'layouts/base.vto',
    order: 2,
    edit_source: '/design-system/components.page.ts',
    content: assets +
      '<div class="ns-builder-intro"><h1>Build your theme</h1><p>Pick a theme and set your own color. The preview shows order screens built from Fresh UI components. The first command creates the order starter in the theme you picked.</p></div>' +
      `<div class="ns-builder" data-builder data-twin-ignore>${panel}<div class="ns-builder__main">${stage}${output}</div></div>` +
      `<p class="ns-builder-foot">The builder offers all ${presets.length} shipped themes: ${
        presets.map((p) => code(p.id)).join(', ')
      }. Apply one with <code>netscript ui:apply --preset &lt;theme&gt;</code>; <a href="/web-layer/how-to/theme-your-app/">Theme your app</a> covers the details.</p>` +
      '<p class="ns-builder-foot"><a href="/design-system/components/">Explore component references</a> · <a href="/design-system/token-contract/">Read the token contract</a></p>',
  };
}
