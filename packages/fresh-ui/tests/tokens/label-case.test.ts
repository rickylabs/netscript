import { assert, assertEquals } from '@std/assert';
import { buildTokens, TOKEN_PRESETS } from '../../tokens.ts';

let cached: ReturnType<typeof buildTokens> | undefined;
const built = () => cached ??= buildTokens({ target: 'app' });

const REGISTRY = new URL('../../registry/', import.meta.url);
const APP_ASSETS = new URL('../../../cli/src/kernel/assets/', import.meta.url);

/** NS One lifts this action on hover; a later rule removes the edge in every other theme. */
const UNTHEMED_EDGES = ['.ns-desktop-update-prompt__action:hover'];

const UPPERCASE_LABELS = ['brutal', 'ns-one', 'pixel', 'studio-utility'];
const UPPERCASE_BADGES = ['brutal', 'ns-one', 'pixel', 'signal', 'studio-signal', 'terminal'];

/** Code, keys, ids, addresses and paths: the only rules that set monospace in every theme. */
const MONOSPACE = [
  'a2ui-surface.css: .ns-a2ui-surface__error-code',
  'a2ui-surface.css: .ns-a2ui-surface__id',
  'attribute-chip.css: .ns-attribute-chip',
  'code-block.css: .ns-code',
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
  'mcp-app-frame.css: .ns-mcp-app-frame__trust, .ns-mcp-app-frame__esc-hint',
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
  readonly selector: string;
  readonly body: string;
}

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
      if (block && text.trim()) block.body += `${text.trim()};`;
      text = '';
      if (character === '}' && block) {
        const selector = blocks.map((parent) => parent.selector).join(' ');
        blocks.pop();
        if (block.body) rules.push({ file: file.split('/').at(-1)!, selector, body: block.body });
      }
    } else text += character;
  }
  return rules;
}

/** Rules that apply to every theme; a rule for one named theme may draw what that theme needs. */
function sharedRules(rules: readonly Rule[]): Rule[] {
  return rules.filter((rule) =>
    !/data-theme='/.test(rule.selector.replaceAll(/:not\([^)]*\)/g, ''))
  );
}

const fixedCapitals = (rules: readonly Rule[]) =>
  sharedRules(rules).filter((rule) =>
    /text-transform:\s*uppercase/i.test(rule.body) && rule.selector !== '.ns-avatar'
  );

const fixedMonospace = (rules: readonly Rule[]) =>
  sharedRules(rules).filter((rule) =>
    /(^|;)font(-family)?:[^;]*(?<!--ns-font-(eyebrow|data|label), )var\(--ns-font-mono/.test(
      rule.body,
    )
  );

/** A hard edge has an offset, no blur, and its length written in the rule. 1px is a hairline. */
function isHardEdge(layer: string): boolean {
  const [x, y, blur] = layer.trim().split(/\s+/);
  const isOffset = (length: string) =>
    /^-?[\d.]+(px|rem|em)?$/.test(length) && parseFloat(length) !== 0 && !/^-?1px$/.test(length);
  return !/inset/.test(layer) && /^0(px)?$/.test(blur ?? '') && (isOffset(x) || isOffset(y));
}

const fixedEdges = (rules: readonly Rule[]) =>
  sharedRules(rules).filter((rule) =>
    !UNTHEMED_EDGES.includes(rule.selector) &&
    [...rule.body.matchAll(/(?:^|;)box-shadow:([^;]*)/g)].some(([, value]) =>
      // Commas inside functions do not separate layers.
      value.split(/,(?![^(]*\))/).some(isHardEdge)
    )
  );

async function shippedRules(): Promise<Rule[]> {
  const rules = (await Promise.all(
    STYLESHEETS.map(async (file) => flatten(file, await Deno.readTextFile(new URL(file)))),
  )).flat();
  assert(rules.length > 1000, 'component stylesheets were not found');
  return rules;
}

const describe = (rules: readonly Rule[]) => rules.map((rule) => `${rule.file}: ${rule.selector}`);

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

Deno.test('shared styles take text case, label font and hard edges from the theme', async () => {
  const rules = await shippedRules();
  assertEquals(describe(fixedCapitals(rules)), [], 'use --ns-label-case or --ns-badge-case');
  assertEquals(describe(fixedEdges(rules)), [], 'a hard edge uses --ns-shadow-control-x and -y');
  assertEquals(
    [...new Set(describe(fixedMonospace(rules)))].sort(),
    [...MONOSPACE].sort(),
    'labels use --ns-font-eyebrow, figures --ns-font-data; only code, keys, ids and paths stay here',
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
  assertEquals(found('.a { box-shadow: 0 4px 0 #000 }'), [0, 0, 1]);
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
});

Deno.test('an inert button stays still and a loading button stays visible', async () => {
  const css = await Deno.readTextFile(new URL('components/ui/button.css', REGISTRY));
  const order = flatten('button.css', css).map((rule) => rule.selector);
  const last = (part: string) => order.findLastIndex((selector) => selector.includes(part));
  const inert = order.indexOf(".ns-btn:disabled, .ns-btn[aria-disabled='true']");
  // These selectors have equal weight, so their order decides.
  assert(inert > last(':is(:hover, :active)') && inert < last("[data-state='loading']:disabled"));
});
