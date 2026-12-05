/**
 * compare-css-parity.ts — rule-level CSS parity comparator.
 *
 * Proves that a CSS refactor (consolidation, native nesting, file moves, reformatting) keeps every
 * effective declaration, or names each regression. Both inputs are flattened to one canonical
 * model: a map from rule key — the enclosing at-rule chain plus one fully resolved selector — to its
 * effective declarations. Nesting (`&`, implicit descendants, nested at-rules) is resolved, selector
 * lists are split, whitespace and comments are normalized outside quoted strings, and within one
 * rule key the later declaration of a property wins unless the earlier one is `!important`, as in
 * the cascade.
 *
 * Source order is part of the model. For every property, the style-rule keys whose effective
 * declaration sets it are kept in cascade order, separately for normal and `!important`
 * declarations, and cascade layers are kept in declaration order. Two rules that set the same
 * property and swap places, or two layers that swap places, are a regression even when every key
 * and value survived: with equal specificity the later rule wins.
 *
 * The model is static: it does not compute styles in a browser, so it cannot prove that two
 * different selectors match the same elements. It proves that every rule key and declaration
 * survived with the same value, context and relative order. The order check is conservative: a
 * reorder between rules that never match the same element is still reported, for review.
 *
 * Usage:
 *   deno run --allow-read .llm/tools/fitness/compare-css-parity.ts \
 *     --before <file|dir> --after <file|dir> [--allow-additions] [--json]
 *
 * A directory input is every `*.css` file below it, parsed in sorted path order as one stylesheet.
 * Exit: 0 = equivalent (or only additions with --allow-additions); 1 = regressions or, without
 * --allow-additions, additions; 2 = usage or parse error.
 */

import { walk } from 'jsr:@std/fs@^1/walk';
import { relative } from 'jsr:@std/path@^1';

/** Effective declarations per canonical rule key, in first-seen key order, plus cascade order. */
export interface CssRuleModel extends ReadonlyMap<string, ReadonlyMap<string, string>> {
  /**
   * Per property (suffixed ` !important` for important declarations), the style-rule keys whose
   * effective declaration sets it, in source order of that declaration.
   */
  readonly cascade: ReadonlyMap<string, readonly string[]>;
  /** Fully qualified cascade layer names, in the order the stylesheet first declares them. */
  readonly layers: readonly string[];
}

/** One difference between the before and after models. */
export interface CssParityDifference {
  readonly kind:
    | 'missing-rule'
    | 'added-rule'
    | 'missing-declaration'
    | 'added-declaration'
    | 'changed-declaration'
    | 'reordered-declaration'
    | 'reordered-layer';
  readonly rule: string;
  readonly property?: string;
  readonly before?: string;
  readonly after?: string;
}

/** Parity verdict with the counts needed to judge how much the comparison covered. */
export interface CssParityReport {
  readonly equivalent: boolean;
  readonly regressions: number;
  readonly additions: number;
  readonly rules: { readonly before: number; readonly after: number };
  readonly declarations: { readonly before: number; readonly after: number };
  /** Rule keys plus declarations compared across the union of both models. */
  readonly comparisons: number;
  readonly differences: readonly CssParityDifference[];
}

/** Unbalanced or truncated CSS; carries the 1-based line of the failure. */
export class CssParseError extends Error {
  constructor(message: string, readonly line: number) {
    super(`${message} (line ${line})`);
    this.name = 'CssParseError';
  }
}

type BodyNode =
  | { readonly kind: 'declaration'; readonly property: string; readonly value: string }
  | { readonly kind: 'statement'; readonly text: string }
  | { readonly kind: 'block'; readonly prelude: string; readonly body: readonly BodyNode[] };

const REGRESSION_KINDS = new Set<CssParityDifference['kind']>([
  'missing-rule',
  'missing-declaration',
  'changed-declaration',
  'reordered-declaration',
  'reordered-layer',
]);

/** Mutable model under construction; `positions` records where each effective declaration sits. */
class RuleModel extends Map<string, Map<string, string>> implements CssRuleModel {
  readonly layers: string[] = [];
  readonly #positions = new Map<string, Map<string, number>>();
  #clock = 0;
  #anonymousLayers = 0;

  get cascade(): ReadonlyMap<string, readonly string[]> {
    const cascade = new Map<string, string[]>();
    for (const [property, rules] of this.#positions) {
      cascade.set(
        property,
        [...rules].sort((left, right) => left[1] - right[1]).map(([key]) => key),
      );
    }
    return cascade;
  }

  /** Move `rule` to the latest cascade position for `property`, in its importance group. */
  place(rule: string, property: string, important: boolean): void {
    for (const group of [property, `${property} !important`]) {
      this.#positions.get(group)?.delete(rule);
    }
    const group = important ? `${property} !important` : property;
    let rules = this.#positions.get(group);
    if (!rules) {
      rules = new Map();
      this.#positions.set(group, rules);
    }
    rules.set(rule, this.#clock++);
  }

  /** Record layer names in first-declaration order; an anonymous layer is always new. */
  declareLayer(parent: string, name: string | undefined): string {
    const local = name ?? `(anonymous ${++this.#anonymousLayers})`;
    const qualified = parent ? `${parent}.${local}` : local;
    if (!this.layers.includes(qualified)) this.layers.push(qualified);
    return qualified;
  }
}

/** Parse one stylesheet into its canonical rule model. */
export function parseCssRules(css: string): CssRuleModel {
  const model = new RuleModel();
  addCssRules(model, css);
  return model;
}

/** Parse several stylesheets, in order, into one model, as if they were concatenated. */
export function parseCssStylesheets(sources: readonly string[]): CssRuleModel {
  const model = new RuleModel();
  for (const css of sources) addCssRules(model, css);
  return model;
}

function addCssRules(model: RuleModel, css: string): void {
  const nodes = parseBody(css, { index: 0 }, false);
  flatten(nodes, { contexts: [], selectors: [], layer: '', cascade: true }, model);
}

/** Compare two canonical models; additions are reported apart from regressions. */
export function compareCssRules(before: CssRuleModel, after: CssRuleModel): CssParityReport {
  const differences: CssParityDifference[] = [];
  let comparisons = 0;
  for (const [rule, declarations] of before) {
    comparisons++;
    const next = after.get(rule);
    if (!next) {
      differences.push({ kind: 'missing-rule', rule });
      continue;
    }
    for (const [property, value] of declarations) {
      comparisons++;
      const updated = next.get(property);
      if (updated === undefined) {
        differences.push({ kind: 'missing-declaration', rule, property, before: value });
      } else if (updated !== value) {
        differences.push({
          kind: 'changed-declaration',
          rule,
          property,
          before: value,
          after: updated,
        });
      }
    }
    for (const [property, value] of next) {
      if (declarations.has(property)) continue;
      comparisons++;
      differences.push({ kind: 'added-declaration', rule, property, after: value });
    }
  }
  for (const [rule, declarations] of after) {
    if (before.has(rule)) continue;
    comparisons += 1 + declarations.size;
    differences.push({ kind: 'added-rule', rule });
  }
  comparisons += compareOrder(before, after, differences);
  const regressions = differences.filter((entry) => REGRESSION_KINDS.has(entry.kind)).length;
  return {
    equivalent: differences.length === 0,
    regressions,
    additions: differences.length - regressions,
    rules: { before: before.size, after: after.size },
    declarations: { before: countDeclarations(before), after: countDeclarations(after) },
    comparisons,
    differences,
  };
}

/**
 * Compare the relative order of what both models share: style rules per property group, and
 * cascade layers. Report the first swapped pair per group; return the number of groups compared.
 */
function compareOrder(
  before: CssRuleModel,
  after: CssRuleModel,
  differences: CssParityDifference[],
): number {
  const firstSwap = (left: readonly string[], right: readonly string[]) => {
    const shared = new Set(right);
    const a = left.filter((entry) => shared.has(entry));
    const kept = new Set(a);
    const b = right.filter((entry) => kept.has(entry));
    const index = a.findIndex((entry, position) => entry !== b[position]);
    // b[index] sat later than a[index] before; now it precedes it.
    return index < 0 ? undefined : { moved: a[index], over: b[index] };
  };
  let comparisons = 0;
  const cascade = after.cascade;
  for (const [property, rules] of before.cascade) {
    const next = cascade.get(property);
    if (!next) continue;
    comparisons++;
    const swap = firstSwap(rules, next);
    if (!swap) continue;
    differences.push({
      kind: 'reordered-declaration',
      rule: swap.moved,
      property,
      before: `precedes ${swap.over}`,
      after: `follows ${swap.over}`,
    });
  }
  comparisons++;
  const layers = firstSwap(before.layers, after.layers);
  if (layers) {
    differences.push({
      kind: 'reordered-layer',
      rule: `@layer ${layers.moved}`,
      before: `precedes ${layers.over}`,
      after: `follows ${layers.over}`,
    });
  }
  return comparisons;
}

/** Read a CSS file, or every `*.css` file below a directory in sorted path order. */
export async function readCssSources(path: string): Promise<string[]> {
  const info = await Deno.stat(path);
  if (info.isFile) return [await Deno.readTextFile(path)];
  const files: string[] = [];
  for await (const entry of walk(path, { exts: ['.css'], includeDirs: false })) {
    files.push(entry.path);
  }
  files.sort((left, right) => relative(path, left).localeCompare(relative(path, right)));
  return await Promise.all(files.map((file) => Deno.readTextFile(file)));
}

function countDeclarations(model: CssRuleModel): number {
  let total = 0;
  for (const declarations of model.values()) total += declarations.size;
  return total;
}

function lineAt(css: string, index: number): number {
  return css.slice(0, index).split('\n').length;
}

/** Scan a block body (or the whole sheet) into declarations, statements and nested blocks. */
function parseBody(css: string, cursor: { index: number }, nested: boolean): BodyNode[] {
  const nodes: BodyNode[] = [];
  let buffer = '';
  let parens = 0;
  const flush = () => {
    const text = buffer.trim();
    buffer = '';
    if (!text) return;
    if (text.startsWith('@')) {
      nodes.push({ kind: 'statement', text: normalizeSpace(text) });
      return;
    }
    const colon = text.indexOf(':');
    if (colon <= 0) {
      throw new CssParseError(`Malformed declaration "${text}"`, lineAt(css, cursor.index));
    }
    nodes.push({
      kind: 'declaration',
      property: normalizeProperty(text.slice(0, colon)),
      value: normalizeValue(text.slice(colon + 1)),
    });
  };
  while (cursor.index < css.length) {
    const char = css[cursor.index];
    if (char === '/' && css[cursor.index + 1] === '*') {
      const end = css.indexOf('*/', cursor.index + 2);
      if (end < 0) throw new CssParseError('Unterminated comment', lineAt(css, cursor.index));
      cursor.index = end + 2;
      buffer += ' ';
      continue;
    }
    if (char === '"' || char === "'") {
      const end = closingQuote(css, cursor.index);
      buffer += css.slice(cursor.index, end + 1);
      cursor.index = end + 1;
      continue;
    }
    cursor.index++;
    if (char === '(') parens++;
    else if (char === ')') parens = Math.max(0, parens - 1);
    else if (parens === 0 && char === ';') {
      flush();
      continue;
    } else if (parens === 0 && char === '{') {
      const prelude = normalizeSpace(buffer);
      buffer = '';
      if (!prelude) throw new CssParseError('Block without a prelude', lineAt(css, cursor.index));
      nodes.push({ kind: 'block', prelude, body: parseBody(css, cursor, true) });
      continue;
    } else if (parens === 0 && char === '}') {
      if (!nested) throw new CssParseError('Unexpected "}"', lineAt(css, cursor.index));
      flush();
      return nodes;
    }
    buffer += char;
  }
  if (nested) throw new CssParseError('Unclosed block', lineAt(css, cursor.index));
  flush();
  return nodes;
}

function closingQuote(css: string, start: number): number {
  const quote = css[start];
  for (let index = start + 1; index < css.length; index++) {
    if (css[index] === '\\') index++;
    else if (css[index] === quote) return index;
  }
  throw new CssParseError('Unterminated string', lineAt(css, start));
}

/** Where a node sits: at-rule chain, resolved parent selectors and the enclosing cascade layer. */
interface FlattenScope {
  readonly contexts: readonly string[];
  readonly selectors: readonly string[];
  readonly layer: string;
  /** False inside keyframes and descriptor blocks, which are not ordered by the cascade. */
  readonly cascade: boolean;
}

/**
 * Flatten nodes under an at-rule context and parent selector list into the model. At-rules whose
 * body holds declarations directly (`@font-face`, `@property`, keyframe steps) use their prelude
 * as the selector part of the key.
 */
function flatten(nodes: readonly BodyNode[], scope: FlattenScope, model: RuleModel): void {
  const { contexts, selectors, layer } = scope;
  const owners = selectors.length > 0 ? selectors : [''];
  for (const node of nodes) {
    if (node.kind === 'statement') {
      declareLayers(model, layer, node.text);
      for (const selector of owners) ruleAt(model, ruleKey([...contexts, selector], node.text));
    } else if (node.kind === 'declaration') {
      for (const selector of owners) {
        const key = ruleKey(contexts, selector);
        if (declare(ruleAt(model, key), node.property, node.value) && scope.cascade) {
          model.place(key, node.property, node.value.endsWith('!important'));
        }
      }
    } else if (node.prelude.startsWith('@')) {
      const atRule = normalizeAtRule(node.prelude);
      const directDeclarations = selectors.length === 0 &&
        node.body.some((child) => child.kind === 'declaration');
      const nested = { ...scope, contexts: [...contexts, atRule] };
      const named = atRule.match(/^@layer\b\s*(.*)$/);
      if (named) nested.layer = model.declareLayer(layer, named[1] || undefined);
      if (directDeclarations) {
        flatten(node.body, { ...scope, selectors: [atRule], cascade: false }, model);
      } else if (/^@keyframes\b/.test(atRule)) {
        flatten(node.body, { ...nested, selectors: [], cascade: false }, model);
      } else flatten(node.body, nested, model);
    } else {
      const resolved = splitTopLevel(node.prelude).flatMap((child) =>
        owners.map((parent) => resolveSelector(parent, child))
      );
      flatten(node.body, { ...scope, selectors: resolved }, model);
    }
  }
}

/** `@layer a, b;` and `@import … layer(name)` declare layers without a block. */
function declareLayers(model: RuleModel, parent: string, statement: string): void {
  const list = statement.match(/^@layer\s+([^;{]+)$/)?.[1];
  if (list) {
    for (const name of splitTopLevel(list)) model.declareLayer(parent, name);
    return;
  }
  const imported = statement.match(/^@import\b.*\slayer(?:\(\s*([^)\s]+)\s*\)|(?=\s|$))/);
  if (imported) model.declareLayer(parent, imported[1]);
}

function ruleKey(contexts: readonly string[], selector: string): string {
  return [...contexts, selector].filter(Boolean).join(' { ');
}

function ruleAt(model: Map<string, Map<string, string>>, key: string): Map<string, string> {
  let rule = model.get(key);
  if (!rule) {
    rule = new Map();
    model.set(key, rule);
  }
  return rule;
}

/** Apply one declaration to its rule; return whether it became the effective value. */
function declare(rule: Map<string, string>, property: string, value: string): boolean {
  const current = rule.get(property);
  if (current?.endsWith('!important') && !value.endsWith('!important')) return false;
  rule.set(property, value);
  return true;
}

/** Resolve one nested selector against its parent; `&` substitutes, otherwise descendant. */
function resolveSelector(parent: string, child: string): string {
  const selector = normalizeSelector(child);
  if (!parent) return selector.replaceAll('&', ':scope');
  if (selector.includes('&')) return normalizeSelector(selector.replaceAll('&', parent));
  return normalizeSelector(`${parent} ${selector}`);
}

/** Split a selector list on commas outside parentheses, brackets and strings. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    const char = list[index];
    if (quote) {
      if (char === '\\') index++;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(list.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/**
 * Apply `transform` to the text outside quoted strings only. Quoted bytes are content
 * (`content: "a  b"` is not `content: "a b"`), so whitespace and commas inside them are kept.
 */
function outsideQuotes(text: string, transform: (segment: string) => string): string {
  let result = '';
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const quote = text[index];
    if (quote !== '"' && quote !== "'") continue;
    let end = index + 1;
    while (end < text.length && text[end] !== quote) end += text[end] === '\\' ? 2 : 1;
    result += transform(text.slice(start, index)) + text.slice(index, end + 1);
    start = index = end + 1;
    index--;
  }
  return result + transform(text.slice(start));
}

function normalizeSpace(text: string): string {
  return outsideQuotes(text, (segment) => segment.replace(/\s+/g, ' ')).trim();
}

/** Normalize combinator spacing outside brackets, parentheses and quoted attribute values. */
function normalizeSelector(selector: string): string {
  let result = '';
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (const char of normalizeSpace(selector)) {
    if (quote) {
      result += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      result += char;
      continue;
    }
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    if (depth === 0 && (char === '>' || char === '+' || char === '~')) {
      result = `${result.trimEnd()} ${char} `;
    } else if (!(char === ' ' && result.endsWith(' '))) result += char;
  }
  return result.trim();
}

function normalizeAtRule(prelude: string): string {
  return outsideQuotes(normalizeSpace(prelude), (segment) =>
    segment
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s*:\s*/g, ': ')
      .replace(/\s*,\s*/g, ', '));
}

function normalizeProperty(property: string): string {
  const name = property.trim();
  return name.startsWith('--') ? name : name.toLowerCase();
}

function normalizeValue(value: string): string {
  return outsideQuotes(normalizeSpace(value), (segment) =>
    segment
      .replace(/\s*,\s*/g, ', ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s*!\s*important$/i, ' !important'));
}

/** Run the comparator CLI and return its exit code. */
export async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      'Usage: compare-css-parity.ts --before <file|dir> --after <file|dir> ' +
        '[--allow-additions] [--json]',
    );
    return 0;
  }
  let before: string | undefined;
  let after: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--before') before = args[++index];
    else if (arg === '--after') after = args[++index];
    else if (arg !== '--json' && arg !== '--allow-additions') {
      console.error(`Unknown argument: ${arg}`);
      return 2;
    }
  }
  if (!before || !after) {
    console.error('--before and --after are required');
    return 2;
  }
  let report: CssParityReport;
  try {
    report = compareCssRules(
      parseCssStylesheets(await readCssSources(before)),
      parseCssStylesheets(await readCssSources(after)),
    );
  } catch (error) {
    if (!(error instanceof CssParseError) && !(error instanceof Deno.errors.NotFound)) throw error;
    console.error(error.message);
    return 2;
  }
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(
      `CSS parity: ${report.equivalent ? 'EQUIVALENT' : 'DIFFERENT'} — ` +
        `${report.rules.before}/${report.rules.after} rules, ` +
        `${report.declarations.before}/${report.declarations.after} declarations, ` +
        `${report.comparisons} comparisons, ${report.regressions} regressions, ` +
        `${report.additions} additions`,
    );
    for (const entry of report.differences) {
      const detail = entry.property
        ? ` ${entry.property}: ${entry.before ?? '∅'} → ${entry.after ?? '∅'}`
        : '';
      console.log(`  ${entry.kind} ${entry.rule}${detail}`);
    }
  }
  if (report.regressions > 0) return 1;
  if (report.additions > 0 && !args.includes('--allow-additions')) return 1;
  return 0;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
