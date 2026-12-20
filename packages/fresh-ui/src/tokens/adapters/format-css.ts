import { legacy } from '../assets/legacy.generated.ts';
import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import type { BuiltToken, TokenContextOutput } from '../domain/token-output.ts';
import { tokenCssValue } from './format-context.ts';

/** Deduplicate effective presets while retaining all requested inputs in build metadata. */
export function effectiveContexts(contexts: readonly TokenContextOutput[]): TokenContextOutput[] {
  const seen = new Set<string>();
  return contexts.filter((context) => {
    const key = `${context.preset.id}/${context.scheme}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type ModernValue = 'oklch' | 'mix' | 'linear';

function modernValue(token: BuiltToken): ModernValue | undefined {
  if (token.type === 'cubicBezier') return token.value.startsWith('linear(') ? 'linear' : undefined;
  return token.type !== 'color'
    ? undefined
    : token.value.startsWith('oklch(')
    ? 'oklch'
    : token.value.startsWith('color-mix(')
    ? 'mix'
    : undefined;
}

/** sRGB hex for a modern color; the DTCG cubic Bézier for a `linear()` easing. */
function baseValue(token: BuiltToken): string | undefined {
  if (token.type !== 'cubicBezier') return token.hex;
  return Array.isArray(token.resolved) ? tokenCssValue(token.type, token.resolved) : undefined;
}

/** The declarations of a block; `modern` selects the values that need an `@supports` guard. */
export function declarations(
  tokens: Readonly<Record<string, BuiltToken>>,
  modern?: ModernValue,
): string {
  return Object.values(tokens).filter((token) => !modern || modernValue(token) === modern).map(
    (token) => {
      // Custom properties accept unsupported functions; real fallbacks need @supports.
      const value = !modern && modernValue(token) ? baseValue(token) : token.value;
      if (value === undefined) throw new Error(`Missing CSS fallback: ${token.cssVar}`);
      return `  ${token.cssVar}: ${value};${token.path[0] === 'ease' ? ' /* @kind other */' : ''}`;
    },
  ).join('\n');
}

/** NS One needs its compatibility ramps and core roles, not every other language pack. */
function appContextTokens(context: TokenContextOutput): Readonly<Record<string, BuiltToken>> {
  if (context.preset.id !== 'ns-one') return context.tokens;
  return selectTokens(
    context,
    (name, token) => !token.sourceOnly && !isPackToken(name) && isSharedRamp(name, token),
  );
}

/** A language pack holds the values that only its own language reads. */
export function isPackToken(name: string): boolean {
  return TOKEN_PRESETS.some(({ language }) =>
    language !== 'ns-one' && name.startsWith(`${language}-`)
  );
}

/** Every role, and of the color ramps only those that the component stylesheets know. */
export function isSharedRamp(name: string, token: BuiltToken): boolean {
  return token.path[0] !== 'color' || Object.hasOwn(legacy.tokens, name);
}

/** Select tokens and add the ones that their values refer to. */
export function selectTokens(
  context: TokenContextOutput,
  select: (name: string, token: BuiltToken) => boolean,
): Readonly<Record<string, BuiltToken>> {
  const names = new Set(
    Object.entries(context.tokens).filter(([name, token]) => select(name, token)).map(([name]) =>
      name
    ),
  );
  // Preserve references introduced by app aliases, including a normally unused ramp or pack.
  const visit = (name: string): void => {
    const token = context.tokens[name];
    if (!token) throw new Error(`Unknown CSS token dependency: ${name}`);
    for (const match of token.value.matchAll(/var\(--ns-([a-z0-9-]+)/g)) {
      if (!names.has(match[1])) {
        names.add(match[1]);
        visit(match[1]);
      }
    }
  };
  for (const name of names) visit(name);
  return Object.fromEntries(Object.entries(context.tokens).filter(([name]) => names.has(name)));
}

/** Ship only the configured preset and the NS One compatibility contexts. */
export function formatTokensCss(
  contexts: readonly TokenContextOutput[],
  defaultPreset: string,
): string {
  const unique = effectiveContexts(contexts);
  // Compatibility follows configured defaults so legacy selectors beat :root on a tie.
  const selected = [
    ...unique.filter((context) => context.preset.id === defaultPreset),
    ...unique.filter((context) => defaultPreset !== 'ns-one' && context.preset.id === 'ns-one'),
  ];
  const blocks = [
    legacy.css,
    '/* Generated through Style Dictionary 5.7.1; edit DTCG sources or semantic app overrides. */',
  ];
  const modernSelectors: { selector: string; tokens: Readonly<Record<string, BuiltToken>> }[] = [];
  for (const context of selected) {
    const tokens = appContextTokens(context);
    const { language, flavor } = context.preset;
    const scheme = context.scheme === 'dark'
      ? "[data-scheme='dark']"
      : ":not([data-scheme='dark'])";
    const base = `[data-theme='${language}']${flavor ? `[data-flavor='${flavor}']` : ''}`;
    const selectors = [`${base}${scheme}`];
    if (context.preset.id === defaultPreset && context.scheme === 'light') {
      selectors.unshift(':root');
    }
    if (context.preset.id === 'studio-utility') {
      selectors.push(`[data-theme='studio']:not([data-flavor])${scheme}`);
    }
    if (context.preset.id === 'ns-one') {
      selectors.push(`[data-theme='${context.scheme}']`);
      if (context.scheme === 'dark') selectors.push("[data-scheme='dark']:not([data-theme])");
    }
    blocks.push(
      `/* Preset ${context.preset.id}/${context.scheme} */\n${
        selectors.join(',\n')
      } {\n  color-scheme: ${context.scheme};\n${declarations(tokens)}\n}`,
    );
    modernSelectors.push({ selector: selectors.join(',\n'), tokens });
  }
  for (
    const [kind, condition] of [
      ['oklch', '(color: oklch(50% 0.1 120))'],
      ['mix', '(color: oklch(50% 0.1 120)) and (color: color-mix(in oklab, red, blue))'],
      ['linear', '(animation-timing-function: linear(0, 1))'],
    ] as const
  ) {
    const modern = modernSelectors.map(({ selector, tokens }) => {
      const values = declarations(tokens, kind);
      return values ? `${selector} {\n${values}\n}` : '';
    }).filter(Boolean);
    // An overridden spring leaves nothing to guard; the color blocks keep their legacy shape.
    if (kind === 'linear' && modern.length === 0) continue;
    blocks.push(`@supports ${condition} {\n${modern.join('\n\n')}\n}`);
  }
  return blocks.join('\n\n') + '\n';
}

/** Extend the original bridge without changing any existing Tailwind aliases. */
export function formatThemeBridge(context: TokenContextOutput, oldBridge: string): string {
  const known = new Set(Object.keys(legacy.tokens));
  const lines: string[] = [];
  for (const [name, token] of Object.entries(appContextTokens(context))) {
    if (known.has(name) || token.path[0] === 'component') continue;
    if (token.type === 'color' && token.path[0] !== 'color') {
      lines.push(`  --color-ns-${name}: var(${token.cssVar});`);
    } else if (name.startsWith('font-') && token.type === 'fontFamily') {
      lines.push(`  --font-${name.slice(5)}: var(${token.cssVar});`);
    } else if (name.startsWith('radius-')) {
      lines.push(`  --radius-ns-${name.slice(7)}: var(${token.cssVar});`);
    } else if (name.startsWith('text-')) {
      lines.push(`  --text-ns-${name.slice(5)}: var(${token.cssVar});`);
    }
  }
  return oldBridge.trimEnd() + '\n\n@theme inline {\n' + lines.join('\n') + '\n}\n';
}
