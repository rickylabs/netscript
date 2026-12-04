/**
 * compare-css-parity.ts — rule-level CSS parity comparator.
 *
 * Proves that a CSS refactor (consolidation, native nesting, file moves, reformatting) keeps every
 * effective declaration, or names each regression. Both inputs are flattened to one canonical
 * model: a map from rule key — the enclosing at-rule chain plus one fully resolved selector — to its
 * effective declarations. Nesting (`&`, implicit descendants, nested at-rules) is resolved, selector
 * lists are split, whitespace and comments are normalized, and within one rule key the later
 * declaration of a property wins unless the earlier one is `!important`, as in the cascade.
 *
 * The model is static: it does not compute styles in a browser, so it cannot prove that two
 * different selectors match the same elements. It proves that every rule key and declaration
 * survived with the same value and context.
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

/** Effective declarations per canonical rule key, in first-seen key order. */
export type CssRuleModel = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** One difference between the before and after models. */
export interface CssParityDifference {
  readonly kind:
    | 'missing-rule'
    | 'added-rule'
    | 'missing-declaration'
    | 'added-declaration'
    | 'changed-declaration';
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
]);

/** Parse one stylesheet into its canonical rule model. */
export function parseCssRules(css: string): CssRuleModel {
  const model = new Map<string, Map<string, string>>();
  addCssRules(model, css);
  return model;
}

/** Parse several stylesheets, in order, into one model, as if they were concatenated. */
export function parseCssStylesheets(sources: readonly string[]): CssRuleModel {
  const model = new Map<string, Map<string, string>>();
  for (const css of sources) addCssRules(model, css);
  return model;
}

function addCssRules(model: Map<string, Map<string, string>>, css: string): void {
  const nodes = parseBody(css, { index: 0 }, false);
  flatten(nodes, [], [], model);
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

/**
 * Flatten nodes under an at-rule context and parent selector list into the model. At-rules whose
 * body holds declarations directly (`@font-face`, `@property`, keyframe steps) use their prelude
 * as the selector part of the key.
 */
function flatten(
  nodes: readonly BodyNode[],
  contexts: readonly string[],
  selectors: readonly string[],
  model: Map<string, Map<string, string>>,
): void {
  const owners = selectors.length > 0 ? selectors : [''];
  for (const node of nodes) {
    if (node.kind === 'statement') {
      for (const selector of owners) ruleAt(model, ruleKey([...contexts, selector], node.text));
    } else if (node.kind === 'declaration') {
      for (const selector of owners) {
        declare(ruleAt(model, ruleKey(contexts, selector)), node.property, node.value);
      }
    } else if (node.prelude.startsWith('@')) {
      const atRule = normalizeAtRule(node.prelude);
      const directDeclarations = selectors.length === 0 &&
        node.body.some((child) => child.kind === 'declaration');
      if (directDeclarations) flatten(node.body, contexts, [atRule], model);
      else if (/^@keyframes\b/.test(atRule)) flatten(node.body, [...contexts, atRule], [], model);
      else flatten(node.body, [...contexts, atRule], selectors, model);
    } else {
      const resolved = splitTopLevel(node.prelude).flatMap((child) =>
        owners.map((parent) => resolveSelector(parent, child))
      );
      flatten(node.body, contexts, resolved, model);
    }
  }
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

function declare(rule: Map<string, string>, property: string, value: string): void {
  const current = rule.get(property);
  if (current?.endsWith('!important') && !value.endsWith('!important')) return;
  rule.set(property, value);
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

function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Normalize combinator spacing outside brackets and parentheses. */
function normalizeSelector(selector: string): string {
  let result = '';
  let depth = 0;
  for (const char of normalizeSpace(selector)) {
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    if (depth === 0 && (char === '>' || char === '+' || char === '~')) {
      result = `${result.trimEnd()} ${char} `;
    } else if (!(char === ' ' && result.endsWith(' '))) result += char;
  }
  return result.trim();
}

function normalizeAtRule(prelude: string): string {
  return normalizeSpace(prelude)
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*:\s*/g, ': ')
    .replace(/\s*,\s*/g, ', ');
}

function normalizeProperty(property: string): string {
  const name = property.trim();
  return name.startsWith('--') ? name : name.toLowerCase();
}

function normalizeValue(value: string): string {
  return normalizeSpace(value)
    .replace(/\s*,\s*/g, ', ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*!\s*important$/i, ' !important');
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
