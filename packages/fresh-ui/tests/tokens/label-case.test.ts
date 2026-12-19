import { assert, assertEquals } from '@std/assert';
import { buildTokens, TOKEN_PRESETS } from '../../tokens.ts';

let cached: ReturnType<typeof buildTokens> | undefined;
const built = () => cached ??= buildTokens({ target: 'app' });

const REGISTRY = new URL('../../registry/', import.meta.url);

const UPPERCASE_LABELS = ['brutal', 'ns-one', 'pixel', 'studio-utility'];
const UPPERCASE_BADGES = ['brutal', 'ns-one', 'pixel', 'signal', 'studio-signal', 'terminal'];

/** Declarations that keep capitals in every theme: initials, and the Terminal `[STATUS]` drawing. */
const FIXED_CAPITALS = ['.ns-avatar', '.ns-flow-diagram__node-status'];

/** One `selector { declarations }` pair of a component stylesheet, without comments. */
interface Rule {
  readonly file: string;
  readonly selector: string;
  readonly body: string;
}

const STYLESHEETS = [
  'styles/layouts.css',
  ...['components/ui/', 'islands/'].flatMap((directory) =>
    [...Deno.readDirSync(new URL(directory, REGISTRY))]
      .filter((entry) => entry.name.endsWith('.css')).map((entry) => directory + entry.name)
  ),
];

async function componentRules(): Promise<Rule[]> {
  const rules: Rule[] = [];
  for (const file of STYLESHEETS) {
    const css = (await Deno.readTextFile(new URL(file, REGISTRY)))
      .replaceAll(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of css.matchAll(/([^{};]+)\{([^{}]*)/g)) {
      rules.push({ file, selector: selector.trim(), body });
    }
  }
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

Deno.test('component styles take text case, label font and hard edges from the theme', async () => {
  const rules = await componentRules();
  assertEquals(
    describe(rules.filter((rule) =>
      /text-transform:\s*uppercase/.test(rule.body) &&
      !FIXED_CAPITALS.some((selector) => rule.selector.includes(selector))
    )),
    [],
    'use var(--ns-label-case) or var(--ns-badge-case)',
  );
  assertEquals(
    describe(rules.filter((rule) =>
      /--ns-(label|badge)-case/.test(rule.body) &&
      /font(-family)?:(?![^;]*--ns-font-eyebrow)[^;]*--ns-font-mono/.test(rule.body)
    )),
    [],
    'labels use var(--ns-font-eyebrow)',
  );
  assertEquals(
    describe(
      rules.filter((rule) =>
        /box-shadow:(?:[^;]*,)?\s*-?[1-9]\d*px\s+-?[1-9]\d*px\s+0(?:px)?\s/.test(rule.body)
      ),
    ),
    [],
    'a hard edge uses the --ns-shadow-control-* roles',
  );
});
