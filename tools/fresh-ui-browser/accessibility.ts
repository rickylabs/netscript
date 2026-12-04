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
const MAX_ITEM_TEXT = 80;

/** True when a selector identifies an element by sibling position rather than identity. */
export function isPositionalSelector(selector: string): boolean {
  return POSITIONAL.test(selector);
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

/** DOM facts read from the ancestor at `depth` (0 is the scanned node itself). */
export interface TargetDescriptor {
  readonly depth: number;
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly text: string;
}

/** Plan the ancestor reads for a positional axe target, or `undefined` when none is needed. */
export function stabilizationPlan(
  target: AxeTarget,
): { readonly selector: string; readonly requests: readonly StabilizationRequest[] } | undefined {
  if (!isPositionalSelector(JSON.stringify(target))) return undefined;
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
 * Read stable identity facts for positional ancestors of one axe target.
 *
 * Runs inside the page through `page.evaluate`, so it must stay self-contained: no imports and no
 * references to module scope. Every attribute list is repeated here for that reason.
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
  const textOf = (root: Node): string => {
    const parts: string[] = [];
    const visit = (node: Node): void => {
      if (node.nodeType === 3) {
        const value = (node.nodeValue ?? '').trim();
        if (value) parts.push(value);
        return;
      }
      const element = node as Element;
      const tag = element.tagName?.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'template') return;
      // Decorative glyphs are not item identity; an icon swap must not rename a finding.
      if (node !== root && element.getAttribute?.('aria-hidden') === 'true') return;
      for (const child of Array.from(node.childNodes)) visit(child);
    };
    visit(root);
    return parts.join(' ').replace(/\s+/g, ' ');
  };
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
    return { depth, tag: element.tagName.toLowerCase(), attributes, text: textOf(element) };
  });
}

function cssString(value: string): string {
  return JSON.stringify(value);
}

function cssIdentifier(value: string): string {
  return value.replace(/^-?\d|[^\w-]/g, (match) => `\\${match}`);
}

/** Deterministic 32-bit FNV-1a, used only to shorten long item text without losing identity. */
function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Stable compound for one ancestor: tag, S3 part attributes, then the first item identity
 * (an identifying attribute, else the item's normalized text). Never uses sibling position.
 */
export function stableCompound(descriptor: TargetDescriptor): string {
  const { attributes } = descriptor;
  const part = PART_ATTRIBUTES.filter((name) => name in attributes)
    .map((name) => `[${name}=${cssString(attributes[name])}]`).join('');
  const itemName = ITEM_ATTRIBUTES.find((name) => attributes[name]);
  const text = descriptor.text.length > MAX_ITEM_TEXT
    ? `${descriptor.text.slice(0, MAX_ITEM_TEXT)}…#${fnv1a(descriptor.text)}`
    : descriptor.text;
  const item = itemName === 'id'
    ? `#${cssIdentifier(attributes.id)}`
    : itemName
    ? `[${itemName}=${cssString(attributes[itemName])}]`
    : text
    ? `:ns-item(${cssString(text)})`
    : '';
  if (!part && !item) {
    throw new Error(`Positional axe target ancestor ${descriptor.tag} has no stable identity`);
  }
  return itemName === 'id' ? `${descriptor.tag}${item}${part}` : `${descriptor.tag}${part}${item}`;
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
 */
export function fingerprints(violations: readonly Violation[]): Record<string, number> {
  const counts: Record<string, number> = {};
  const owners = new Map<string, string>();
  for (const violation of violations) {
    if (violation.impact !== 'serious' && violation.impact !== 'critical') continue;
    for (const node of violation.nodes) {
      const target = node.stableTarget ?? node.target;
      const key = JSON.stringify([violation.id, violation.impact, target]);
      if (isPositionalSelector(JSON.stringify(target))) {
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
        (parsed[1] !== 'serious' && parsed[1] !== 'critical') || !Array.isArray(parsed[2]) ||
        !parsed[2].length || parsed[2].some((part) => typeof part !== 'string')
      ) throw new Error(`Malformed axe fingerprint in ${name}: ${key}`);
      if (isPositionalSelector(key)) {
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
