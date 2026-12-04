/**
 * Shared accessibility, URL policy, `@checks`, and prop-narrowing helpers for A2UI Preact renderers.
 *
 * @module
 */

import { h, type JSX } from 'preact';
import type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiCheckRule,
  A2uiComponentNode,
  OriginCheckedLinkPolicy,
} from '@netscript/ai/a2ui';
import { resolveStatusTone } from '../../presentation/status-tones.ts';
import type { A2uiRenderContext } from '../domain/registry-types.ts';

/** ARIA attribute bag derived from an A2UI node's `@accessibility` mixin. */
export interface A2uiAriaProps {
  readonly 'aria-label'?: string;
  readonly 'aria-description'?: string;
  readonly 'aria-live'?: 'off' | 'polite' | 'assertive';
  readonly 'aria-hidden'?: 'true' | 'false';
}

/** Narrow a value to a string when primitive, or `undefined`. */
export function readTextValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/** Read a finite numeric value or fallback. */
export function readNumberValue(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/** Narrow an optional prop to a typed {@link A2uiAction}. */
export function asA2uiAction(value: unknown): A2uiAction | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const rec = value as Record<string, unknown>;
  if (typeof rec.event === 'object' && rec.event !== null && !Array.isArray(rec.event)) {
    return value as A2uiAction;
  }
  if (
    typeof rec.functionCall === 'object' &&
    rec.functionCall !== null &&
    !Array.isArray(rec.functionCall)
  ) {
    return value as A2uiAction;
  }
  return undefined;
}

/** Narrow an optional `@checks` / `checks` prop to a readonly array of {@link A2uiCheckRule}. */
export function readCheckRules(node: A2uiComponentNode): readonly A2uiCheckRule[] | undefined {
  const raw = node['@checks'] ?? node.checks;
  if (!Array.isArray(raw)) return undefined;
  return raw as readonly A2uiCheckRule[];
}

/** Extract resolved ARIA props from a component node's `@accessibility` attribute bag. */
export function extractAccessibilityProps(ctx: A2uiRenderContext): A2uiAriaProps {
  const raw = ctx.node['@accessibility'] as A2uiAccessibilityAttributes | undefined;
  if (!raw || typeof raw !== 'object') return {};
  const label = raw.label !== undefined
    ? readTextValue(ctx.readDynamicValue(raw.label))
    : undefined;
  const description = raw.description !== undefined
    ? readTextValue(ctx.readDynamicValue(raw.description))
    : undefined;
  const live = raw.live === 'off' || raw.live === 'polite' || raw.live === 'assertive'
    ? raw.live
    : undefined;
  const hidden = typeof raw.hidden === 'boolean' ? (raw.hidden ? 'true' : 'false') : undefined;
  return {
    ...(label ? { 'aria-label': label } : {}),
    ...(description ? { 'aria-description': description } : {}),
    ...(live ? { 'aria-live': live } : {}),
    ...(hidden ? { 'aria-hidden': hidden } : {}),
  };
}

/** Validate a model-authored media/image URL via {@link OriginCheckedLinkPolicy}. */
export function sanitizeMediaUrl(
  rawUrl: unknown,
  linkPolicy: OriginCheckedLinkPolicy,
): string | undefined {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) return undefined;
  const decision = linkPolicy.evaluate({
    url: rawUrl,
    source: 'model',
    requireUserActivation: false,
  });
  return decision.allowed ? decision.url : undefined;
}

/** Compute optional CSS flex weight inline style when `weight` is a positive finite number. */
export function weightStyle(
  weight: unknown,
): Readonly<Record<string, string | number>> | undefined {
  if (typeof weight === 'number' && Number.isFinite(weight) && weight > 0) {
    return { flexGrow: weight };
  }
  return undefined;
}

/** Render inline validation messages emitted by `@checks` rules on checkable inputs. */
export function renderCheckMessages(
  messages: readonly string[],
  inputId: string,
): JSX.Element | null {
  if (messages.length === 0) return null;
  return h(
    'div',
    {
      id: `${inputId}-errors`,
      role: 'alert',
      class: 'ns-a2ui-checks',
      'data-a2ui-checks-invalid': 'true',
    },
    messages.map((message, index) =>
      h('p', { key: index, class: 'ns-a2ui-checks__message' }, message)
    ),
  );
}

/** Detect whether a DOM event represents genuine transient user activation. */
export function isEventUserActivated(event?: Event): boolean {
  if (event && event.isTrusted === true) return true;
  const nav = typeof navigator !== 'undefined'
    ? (navigator as { readonly userActivation?: { readonly isActive?: boolean } })
    : undefined;
  return nav?.userActivation?.isActive === true;
}

/** Build canonical Fresh-UI `data-scope` + `data-part` attribute bags. */
export function dp(
  scope: string,
  part: string,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return { 'data-scope': scope, 'data-part': part, ...extra };
}

/** Render a canonical Fresh-UI status badge using shared L1 {@link resolveStatusTone}. */
export function renderStatusBadge(
  label: string,
  statusOrVariant: string,
  extra?: Record<string, unknown>,
): JSX.Element {
  const tone = resolveStatusTone(statusOrVariant);
  return h(
    'span',
    {
      class: 'ns-badge',
      ...dp('badge', 'root', {
        'data-variant': tone === 'neutral' ? 'muted' : tone,
        'data-emphasis': 'subtle',
        ...extra,
      }),
    },
    h('span', { class: 'ns-badge__dot', ...dp('badge', 'dot', { 'aria-hidden': 'true' }) }),
    h('span', dp('badge', 'label'), label),
  );
}
