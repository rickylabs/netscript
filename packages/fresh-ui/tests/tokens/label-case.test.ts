import { assert, assertEquals } from '@std/assert';
import { buildTokens, TOKEN_PRESETS } from '../../tokens.ts';

let cached: ReturnType<typeof buildTokens> | undefined;
const built = () => cached ??= buildTokens({ target: 'app' });

const REGISTRY = new URL('../../registry/', import.meta.url);
const APP_ASSETS = new URL('../../../cli/src/kernel/assets/', import.meta.url);

const UPPERCASE_LABELS = ['brutal', 'ns-one', 'pixel', 'studio-utility'];
const UPPERCASE_BADGES = ['brutal', 'ns-one', 'pixel', 'signal', 'studio-signal', 'terminal'];

/** Code, keys, hashes, addresses and paths: the only rules that set monospace in every theme. */
const MONOSPACE = [
  'a2ui-surface.css: .ns-a2ui-surface__error-code',
  'a2ui-surface.css: .ns-a2ui-surface__id',
  'attribute-chip.css: .ns-attribute-chip',
  'code-block.css: .ns-code',
  'command-palette.css: .ns-cmdk__close-key',
  'command-palette.css: .ns-cmdk__item-url, .ns-cmdk__item-hash',
  'desktop-tray-menu.css: .ns-desktop-tray-menu__accelerator',
  "file-path-chip.css: .ns-file-path-chip > [data-part='path']",
  'file-tree.css: .ns-file-tree',
  'kbd.css: .ns-keycap',
  'key-value-editor.css: .ns-kv-editor & :is([data-part=key-input],[data-part=input])',
  'layouts.css: .ns-kbd',
  'markdown.css: .ns-markdown :is(h1, h2, h3, h4) a.ns-heading-anchor',
  'markdown.css: .ns-markdown code',
  'markdown.css: .ns-markdown kbd',
  'mcp-app-frame.css: .ns-mcp-app-frame__error-code',
  'mcp-app-frame.css: .ns-mcp-app-frame__esc-hint',
  'mcp-app-frame.css: .ns-mcp-app-frame__uri',
  'menu-items.css: .ns-menu-items__item kbd',
  'message.css: .ns-inline-code',
  "questionnaire.css: .ns-questionnaire [data-part='shortcut']",
  'search.css: .ns-kbd',
  'secret-field.css: .ns-secret-field & [data-part=input]',
  'tool-approval-card.css: .ns-tool-approval-card__code',
  'tool-approval-card.css: .ns-tool-approval-card__operation',
  'tool-call-card.css: .ns-tool-call__io pre',
  'tool-call-card.css: .ns-tool-call__name',
  'workspace.css.template: .workspace-command',
];

/** One flattened rule: the selectors of all enclosing blocks and the declarations of its own. */
interface Rule {
  readonly file: string;
  readonly blocks: readonly string[];
  readonly body: string;
}

const selectorOf = (rule: Rule) => rule.blocks.join(' ');

const STYLESHEETS = [
  ...files(REGISTRY).filter((file) => file.endsWith('.css') && !file.includes('/registry/theme/')),
  // The design reference pages show token names and source code.
  ...files(APP_ASSETS).filter((file) =>
    file.endsWith('.css.template') && !file.endsWith('/design.css.template')
  ),
];

function files(directory: URL): string[] {
  return [...Deno.readDirSync(directory)].flatMap((entry) =>
    entry.isDirectory
      ? files(new URL(`${entry.name}/`, directory))
      : [new URL(entry.name, directory).href]
  );
}

/** Split at a separator that is not inside parentheses. */
function split(value: string, separator: ',' | ' '): string[] {
  const parts = [''];
  let depth = 0;
  for (const character of value) {
    if (character === '(') depth++;
    if (character === ')') depth--;
    if (character === separator && depth === 0) parts.push('');
    else parts[parts.length - 1] += character;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** Flatten nested CSS. Declarations after a nested block still belong to their own block. */
function flatten(file: string, source: string): Rule[] {
  const css = source.replaceAll(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const blocks: { selector: string; body: string }[] = [];
  let text = '';
  for (const character of css) {
    if (character === '{') {
      blocks.push({ selector: text.trim().replaceAll(/\s+/g, ' '), body: '' });
      text = '';
    } else if (character === ';' || character === '}') {
      const block = blocks.at(-1);
      const declaration = text.trim().replaceAll(/\s+/g, ' ').replace(/ ?: ?/, ':');
      if (block && declaration) block.body += `${declaration};`;
      text = '';
      if (character === '}' && block) {
        const selectors = blocks.map((parent) => parent.selector);
        blocks.pop();
        if (block.body) {
          rules.push({ file: file.split('/').at(-1)!, blocks: selectors, body: block.body });
        }
      }
    } else text += character;
  }
  return rules;
}

/** A rule for one named theme may draw what that theme needs. Every other rule is shared. */
function isShared(rule: Rule): boolean {
  return rule.blocks.every((selector) =>
    split(selector, ',').some((part) => !/data-theme='/.test(part.replaceAll(/:not\([^)]*\)/g, '')))
  );
}

const values = (rule: Rule, property: RegExp) =>
  rule.body.split(';').flatMap((declaration) => {
    const [name, ...value] = declaration.split(':');
    return property.test(name) ? [value.join(':')] : [];
  });

const fixedCapitals = (rules: readonly Rule[]) =>
  rules.filter((rule) =>
    isShared(rule) && selectorOf(rule) !== '.ns-avatar' &&
    values(rule, /^text-transform$/i).some((value) => /^uppercase/i.test(value))
  );

const fixedMonospace = (rules: readonly Rule[]) =>
  rules.filter((rule) =>
    isShared(rule) &&
    values(rule, /^font(-family)?$/i).some((value) =>
      /(?<!--ns-font-(eyebrow|number|data|label), )var\(--ns-font-mono|monospace/i.test(value)
    )
  );

/** A hard edge has an offset, no blur, and its length written in the rule. 1px is a hairline. */
function isHardEdge(layer: string): boolean {
  const parts = split(layer, ' ');
  const [x, y, blur = '0'] = parts.filter((part) => /^-?[\d.]+(px|rem|em)?$/.test(part));
  const isOffset = (length = '0') => parseFloat(length) !== 0 && !/^-?1px$/.test(length);
  return !parts.includes('inset') && parseFloat(blur) === 0 && (isOffset(x) || isOffset(y));
}

const hasHardEdge = (rule: Rule) =>
  values(rule, /^box-shadow$/i).some((value) => split(value, ',').some(isHardEdge));

/** NS One may draw an edge when a later rule takes it away in every other theme. */
function isEdgeOfNsOne(rule: Rule, later: readonly Rule[]): boolean {
  const element = selectorOf(rule).replace(/:hover$/, '');
  return later.some((other) =>
    other.file === rule.file && !hasHardEdge(other) && values(other, /^box-shadow$/).length > 0 &&
    /^:(where\(:)?root\[data-theme\]:not\(\[data-theme='ns-one'\]\)/.test(selectorOf(other)) &&
    selectorOf(other).endsWith(` ${element}`)
  );
}

const fixedEdges = (rules: readonly Rule[]) =>
  rules.filter((rule, index) =>
    isShared(rule) && hasHardEdge(rule) && !isEdgeOfNsOne(rule, rules.slice(index + 1))
  );

async function shippedRules(): Promise<Rule[]> {
  const rules = (await Promise.all(
    STYLESHEETS.map(async (file) => flatten(file, await Deno.readTextFile(new URL(file)))),
  )).flat();
  assert(rules.length > 1000, 'component stylesheets were not found');
  return rules;
}

const describe = (rules: readonly Rule[]) =>
  rules.map((rule) => `${rule.file}: ${selectorOf(rule)}`);

Deno.test('label and badge case follow the design of each preset', async () => {
  const build = await built();
  const presets = (role: string, value: string) =>
    [
      ...new Set(
        build.contexts.filter((context) => context.tokens[role]?.value === value)
          .map((context) => context.preset.id),
      ),
    ].sort();
  assertEquals(presets('label-case', 'uppercase'), UPPERCASE_LABELS);
  assertEquals(presets('badge-case', 'uppercase'), UPPERCASE_BADGES);
  assertEquals(
    presets('label-case', 'none').length,
    TOKEN_PRESETS.length - UPPERCASE_LABELS.length,
  );
  assertEquals(
    presets('badge-case', 'none').length,
    TOKEN_PRESETS.length - UPPERCASE_BADGES.length,
  );
});

Deno.test('labels in sentence case use the normal label tracking', async () => {
  const build = await built();
  for (const { preset, tokens } of build.contexts) {
    if (tokens['label-case'].value === 'uppercase') continue;
    for (const role of ['tracking-wide', 'label-tracking']) {
      assert(
        ['var(--ns-tracking-label)', tokens['tracking-label'].value].includes(tokens[role].value),
        `${preset.id}/${role} is ${tokens[role].value}`,
      );
    }
  }
});

Deno.test('numbers use the data font, and the label font in Studio Utility', async () => {
  const build = await built();
  for (const { preset, tokens } of build.contexts) {
    const source = preset.id === 'studio-utility' ? 'font-mono' : 'font-data';
    assert(
      [`var(--ns-${source})`, tokens[source].value].includes(tokens['font-number'].value),
      `${preset.id}/font-number is ${tokens['font-number'].value}`,
    );
  }
});

Deno.test('component markup takes text case from the theme', async () => {
  const markup = [...files(REGISTRY), ...files(APP_ASSETS)].filter((file) =>
    /\.tsx(\.template)?$/.test(file)
  );
  assert(markup.length > 100, 'component sources were not found');
  for (const file of markup) {
    const source = await Deno.readTextFile(new URL(file));
    assert(!/class(Name)?=['"{][^>]*(?<![\w,-])uppercase(?![\w)])/.test(source), file);
  }
});

Deno.test('shared styles take text case, label font and hard edges from the theme', async () => {
  const rules = await shippedRules();
  assertEquals(describe(fixedCapitals(rules)), [], 'use --ns-label-case or --ns-badge-case');
  assertEquals(describe(fixedEdges(rules)), [], 'a hard edge uses --ns-shadow-control-x and -y');
  assertEquals(
    [...new Set(describe(fixedMonospace(rules)))].sort(),
    [...MONOSPACE].sort(),
    'labels use --ns-font-eyebrow, numbers --ns-font-number; only code, keys, hashes and paths stay here',
  );
});

Deno.test('the style guard finds each fixed trait', () => {
  const found = (css: string) => {
    const rules = flatten('sample.css', css);
    return [fixedCapitals(rules), fixedMonospace(rules), fixedEdges(rules)].map((list) =>
      list.length
    );
  };
  assertEquals(found('.a { text-transform: UPPERCASE }'), [1, 0, 0]);
  assertEquals(found('.a { &:hover { color: red } text-transform: uppercase }'), [1, 0, 0]);
  assertEquals(found('.a { font-family: var(--ns-font-mono) }'), [0, 1, 0]);
  assertEquals(found('.a { font: 11px/1 var(--ns-font-mono) }'), [0, 1, 0]);
  assertEquals(found('.a { font-family : var(--ns-font-mono) }'), [0, 1, 0]);
  assertEquals(found('.a { font-family: ui-monospace, monospace }'), [0, 1, 0]);
  assertEquals(found('.a { box-shadow: 0 4px 0 #000 }'), [0, 0, 1]);
  assertEquals(found('.a { box-shadow: #000 3px 3px 0 }'), [0, 0, 1]);
  assertEquals(found('.a { box-shadow: 3px 3px #000 }'), [0, 0, 1]);
  assertEquals(found('.a { box-shadow: 3px 3px 0rem color-mix(in srgb, red 5%, blue) }'), [
    0,
    0,
    1,
  ]);
  assertEquals(found('.a { box-shadow: 0 1px 2px red, 0.25rem 0.25rem 0 red }'), [0, 0, 1]);
  assertEquals(found('.a { box-shadow: 0 0 0 1px red, 0 4px 8px red }'), [0, 0, 0]);
  assertEquals(found('.a { box-shadow: 0 1px 0 red }'), [0, 0, 0]);
  assertEquals(found('.a { box-shadow: 0 0 0 1px red inset, 3px 3px 0 rgb(0, 0, 0) }'), [0, 0, 1]);
  assertEquals(found('.a { font-family: var(--ns-font-data, var(--ns-font-mono)) }'), [0, 0, 0]);
  assertEquals(
    found(":root[data-theme]:not([data-theme='ns-one']) .a { text-transform: uppercase }"),
    [1, 0, 0],
  );
  assertEquals(found(":root[data-theme='terminal'] .a { text-transform: uppercase }"), [0, 0, 0]);
  assertEquals(found(":root[data-theme='terminal'] .x, .a { text-transform: uppercase }"), [
    1,
    0,
    0,
  ]);
  const edge = '.a:hover { box-shadow: 2px 2px 0 red }';
  const others = ":root[data-theme]:not([data-theme='ns-one']) .a { box-shadow: none }";
  assertEquals(found(`${edge} ${others}`), [0, 0, 0]);
  assertEquals(found(`${others} ${edge}`), [0, 0, 1]);
});

Deno.test('an inert button stays still and a loading button stays visible', async () => {
  const css = await Deno.readTextFile(new URL('components/ui/button.css', REGISTRY));
  const order = flatten('button.css', css).map(selectorOf);
  const last = (part: string) => order.findLastIndex((selector) => selector.includes(part));
  const inert = order.indexOf(".ns-btn:disabled, .ns-btn[aria-disabled='true']");
  // These selectors have equal weight, so their order decides.
  assert(inert > last(':is(:hover, :active)') && inert < last("[data-state='loading']:disabled"));
});
