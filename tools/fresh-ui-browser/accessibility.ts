/// <reference lib="dom" />
import type { Result } from 'axe-core';

type AxeTarget = Result['nodes'][number]['target'];

/** One scanned axe node; `stableTarget` replaces a positional axe target when present. */
export type FingerprintNode = Pick<Result['nodes'][number], 'target'> & {
  stableTarget?: AxeTarget;
};

type Violation = Pick<Result, 'id' | 'impact'> & {
  nodes: ReadonlyArray<FingerprintNode>;
};

/** S3 component part identity, in fingerprint order. */
export const PART_ATTRIBUTES = ['data-scope', 'data-part', 'data-slot'] as const;
/** Attributes that name one item among sibling parts, in priority order. */
export const ITEM_ATTRIBUTES = [
  'id',
  'data-registry-item',
  'data-value',
  'name',
  'href',
  'for',
] as const;

const POSITIONAL =
  /:(?:nth-child|nth-last-child|nth-of-type|nth-last-of-type)\(|:(?:first|last|only)-(?:child|of-type)(?![\w-])/;

/** Selector text with quoted strings and escaped characters blanked, so values never match. */
function selectorSyntax(selector: string): string {
  return selector.replace(/\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, '_');
}

/**
 * True when a selector identifies an element by sibling position rather than identity. Attribute
 * values and escaped characters are ignored: `[data-value="a:first-child"]` is not positional.
 */
export function isPositionalSelector(selector: string): boolean {
  return POSITIONAL.test(selectorSyntax(selector));
}

/** Every selector string of an axe target, including frame and shadow-root parts. */
function targetSelectors(target: unknown): string[] {
  return Array.isArray(target) ? target.flatMap(targetSelectors) : [String(target)];
}

/** True when any selector of an axe target, frame and shadow parts included, is positional. */
export function isPositionalTarget(target: AxeTarget): boolean {
  return targetSelectors(target).some(isPositionalSelector);
}

/** Split a selector on top-level child combinators, honoring escapes, quotes and brackets. */
export function splitChildSelectors(selector: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let current = '';
  for (let index = 0; index < selector.length; index++) {
    const char = selector[index];
    if (char === '\\') {
      current += char + (selector[index + 1] ?? '');
      index++;
      continue;
    }
    if (quote) {
      if (char === quote) quote = undefined;
      current += char;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '[' || char === '(') depth++;
    else if (char === ']' || char === ')') depth--;
    if (char === '>' && depth === 0) {
      segments.push(current.trim());
      current = '';
      continue;
    }
    if ((char === '+' || char === '~' || /\s/.test(char)) && depth === 0 && current.trim()) {
      // Descendant and sibling combinators do not map one segment to one ancestor.
      const rest = selector.slice(index).trimStart();
      if (!rest.startsWith('>')) {
        throw new Error(`Unsupported positional axe target combinator: ${selector}`);
      }
      continue;
    }
    if (/\s/.test(char) && depth === 0) continue;
    current += char;
  }
  if (quote || depth !== 0) throw new Error(`Unbalanced axe target selector: ${selector}`);
  segments.push(current.trim());
  if (segments.some((segment) => !segment)) {
    throw new Error(`Empty axe target segment: ${selector}`);
  }
  return segments;
}

/** One ancestor of a scanned node whose positional segment needs a stable identity. */
export interface StabilizationRequest {
  readonly depth: number;
  readonly segment: string;
}

/** Identity attributes read from the ancestor at `depth` (0 is the scanned node itself). */
export interface TargetDescriptor {
  readonly depth: number;
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
}

/** Plan the ancestor reads for a positional axe target, or `undefined` when none is needed. */
export function stabilizationPlan(
  target: AxeTarget,
): { readonly selector: string; readonly requests: readonly StabilizationRequest[] } | undefined {
  if (!isPositionalTarget(target)) return undefined;
  if (target.length !== 1 || typeof target[0] !== 'string') {
    throw new Error(
      `Positional axe target crosses a frame or shadow root: ${JSON.stringify(target)}`,
    );
  }
  const selector = target[0];
  const segments = splitChildSelectors(selector);
  const requests = segments.flatMap((segment, index) =>
    isPositionalSelector(segment) ? [{ depth: segments.length - 1 - index, segment }] : []
  );
  return { selector, requests };
}

/**
 * Read identity attributes for the positional ancestors of one axe target.
 *
 * Runs inside the page through `page.evaluate`, so it must stay self-contained: no imports and no
 * references to module scope. The attribute list is repeated here for that reason. Descendant
 * text is never read: copy, link order and timestamps inside a part are not its identity.
 */
export function collectTargetDescriptors(
  input: { readonly selector: string; readonly requests: readonly StabilizationRequest[] },
): TargetDescriptor[] {
  const names = ['data-scope', 'data-part', 'data-slot', 'id', 'data-registry-item', 'data-value']
    .concat(['name', 'href', 'for']);
  const found = globalThis.document.querySelectorAll(input.selector);
  if (found.length !== 1) {
    throw new Error(
      `Axe target must match exactly one element (${found.length}): ${input.selector}`,
    );
  }
  return input.requests.map(({ depth, segment }) => {
    let element: Element | null = found[0];
    for (let step = 0; step < depth && element; step++) element = element.parentElement;
    if (!element || !element.matches(segment)) {
      throw new Error(
        `Axe target segment ${segment} is not ancestor ${depth} of ${input.selector}`,
      );
    }
    const attributes: Record<string, string> = {};
    for (const name of names) {
      const value = element.getAttribute(name);
      if (value !== null) attributes[name] = value;
    }
    return { depth, tag: element.tagName.toLowerCase(), attributes };
  });
}

/**
 * Confirm in the page that a stable target selects the scanned node and nothing else.
 *
 * Runs inside the page through `page.evaluate` and must stay self-contained. A stable target that
 * also selects a passing sibling (two rows with the same identity) would let an allowance move to
 * a different node unnoticed, so it fails instead.
 */
export function confirmStableTarget(
  input: { readonly selector: string; readonly stable: string },
): number {
  const scanned = globalThis.document.querySelectorAll(input.selector);
  if (scanned.length !== 1) {
    throw new Error(
      `Axe target must match exactly one element (${scanned.length}): ${input.selector}`,
    );
  }
  const matches = globalThis.document.querySelectorAll(input.stable);
  if (matches.length !== 1 || matches[0] !== scanned[0]) {
    throw new Error(
      `Stable axe target must select only the scanned node (${matches.length} matches); give ` +
        `the repeated part a unique id or data-value: ${input.stable}`,
    );
  }
  return matches.length;
}

/** A CSS string literal; quotes, backslashes and control characters use CSS escapes. */
function cssString(value: string): string {
  const escaped = value.replace(/["\\]/g, '\\$&')
    .replace(/[\n\r\t\f\v]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `);
  return `"${escaped}"`;
}

/**
 * Stable compound for one ancestor: its tag, its S3 part attributes, then its first item identity
 * attribute. The result is plain CSS, so the page can prove it selects one node. It never uses
 * sibling position or descendant text; an ancestor with neither part nor item identity fails.
 */
export function stableCompound(descriptor: TargetDescriptor): string {
  const { attributes } = descriptor;
  const part = PART_ATTRIBUTES.filter((name) => name in attributes)
    .map((name) => `[${name}=${cssString(attributes[name])}]`).join('');
  const itemName = ITEM_ATTRIBUTES.find((name) => attributes[name]);
  const item = itemName ? `[${itemName}=${cssString(attributes[itemName])}]` : '';
  if (!part && !item) {
    throw new Error(
      `Positional axe target ancestor ${descriptor.tag} has no stable identity; give it an S3 ` +
        `data-part/data-slot or an item attribute (${ITEM_ATTRIBUTES.join(', ')})`,
    );
  }
  return `${descriptor.tag}${part}${item}`;
}

/** Replace each positional segment of an axe target with its stable compound. */
export function stableTarget(
  target: AxeTarget,
  descriptors: readonly TargetDescriptor[],
): AxeTarget {
  const plan = stabilizationPlan(target);
  if (!plan) return target;
  const segments = splitChildSelectors(plan.selector);
  const rebuilt = segments.map((segment, index) => {
    if (!isPositionalSelector(segment)) return segment;
    const depth = segments.length - 1 - index;
    const descriptor = descriptors.find((candidate) => candidate.depth === depth);
    if (!descriptor) throw new Error(`Missing stable identity for ${segment} in ${plan.selector}`);
    return stableCompound(descriptor);
  }).join(' > ');
  if (isPositionalSelector(rebuilt)) {
    throw new Error(`Stable target is still positional: ${rebuilt}`);
  }
  return [rebuilt];
}

/**
 * Match individual serious/critical nodes, never whole rules or subtrees.
 *
 * Keys use the stable target when one was attached. A positional key, or two distinct scanned
 * nodes that resolve to one key (a selector collision), fails instead of merging their counts.
 * `confirmStableTarget` additionally proves in the page that a stable key excludes passing nodes.
 */
export function fingerprints(violations: readonly Violation[]): Record<string, number> {
  const counts: Record<string, number> = {};
  const owners = new Map<string, string>();
  for (const violation of violations) {
    if (violation.impact !== 'serious' && violation.impact !== 'critical') continue;
    for (const node of violation.nodes) {
      const target = node.stableTarget ?? node.target;
      const key = JSON.stringify([violation.id, violation.impact, target]);
      if (isPositionalTarget(target)) {
        throw new Error(`Positional axe fingerprint; attach a stable part/slot target: ${key}`);
      }
      const raw = JSON.stringify(node.target);
      const owner = owners.get(key);
      if (owner !== undefined && owner !== raw) {
        throw new Error(`Axe fingerprint collision: ${key} identifies both ${owner} and ${raw}`);
      }
      owners.set(key, raw);
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)),
  );
}

/** Reject regressions and stale allowances so a reviewed baseline can only be lowered explicitly. */
export function verifyAccessibility(
  violations: readonly Violation[],
  expected: Readonly<Record<string, number>>,
): void {
  const actual = fingerprints(violations);
  const changed = [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter((key) => (actual[key] ?? 0) !== (expected[key] ?? 0))
    .map((key) => ({
      fingerprint: JSON.parse(key),
      expected: expected[key] ?? 0,
      actual: actual[key] ?? 0,
    }));
  if (changed.length) {
    throw new Error(
      `Axe baseline mismatch (new findings or stale allowances): ${
        JSON.stringify(changed, null, 2)
      }`,
    );
  }
}

/** Reviewed baseline shape; schema 2 keys every finding by stable part/slot identity. */
export interface AxeBaseline {
  readonly schemaVersion: number;
  readonly engine: { readonly name: string; readonly version: string };
  readonly debt: Readonly<Record<string, string>>;
  readonly cases: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** An axe target: selectors per frame, where a shadow-root path is a nested selector list. */
function isAxeTarget(value: unknown): boolean {
  const selector = (part: unknown) => typeof part === 'string' && part.length > 0;
  return Array.isArray(value) && value.length > 0 &&
    value.every((part) =>
      selector(part) || (Array.isArray(part) && part.length > 0 && part.every(selector))
    );
}

/** Fail closed on a baseline that could hide a finding: positional keys, bad counts or no debt. */
export function assertStableBaseline(baseline: AxeBaseline): void {
  if (baseline.schemaVersion !== 2) {
    throw new Error(`Axe baseline schemaVersion must be 2, got ${baseline.schemaVersion}`);
  }
  for (const [name, allowances] of Object.entries(baseline.cases)) {
    for (const [key, count] of Object.entries(allowances)) {
      const parsed = JSON.parse(key) as unknown;
      if (
        !Array.isArray(parsed) || parsed.length !== 3 || typeof parsed[0] !== 'string' ||
        (parsed[1] !== 'serious' && parsed[1] !== 'critical') || !isAxeTarget(parsed[2])
      ) throw new Error(`Malformed axe fingerprint in ${name}: ${key}`);
      if (isPositionalTarget(parsed[2] as AxeTarget)) {
        throw new Error(`Positional axe fingerprint in ${name}: ${key}`);
      }
      if (!Number.isInteger(count) || count < 1) {
        throw new Error(`Axe allowance must be a positive integer in ${name}: ${key}`);
      }
      if (!(parsed[0] in baseline.debt)) {
        throw new Error(`Axe allowance has no recorded debt owner in ${name}: ${key}`);
      }
    }
  }
}
