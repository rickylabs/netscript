/**
 * @module
 * Shared L1 status-to-tone and risk-to-tone contracts for `@netscript/fresh-ui`.
 */

/** Canonical Fresh-UI semantic tone identifiers for badges, borders, and status chips. */
export type StatusTone = 'info' | 'neutral' | 'success' | 'warning' | 'destructive' | 'muted';

/** Normalized status keys shared across pipelines, approvals, tool calls, and surfaces. */
export type SharedStatusKey =
  | 'running'
  | 'active'
  | 'submitting'
  | 'initializing'
  | 'mounting'
  | 'proxy-ready'
  | 'streaming'
  | 'waiting-root'
  | 'waiting-resource'
  | 'pending'
  | 'awaiting-approval'
  | 'done'
  | 'passed'
  | 'approved'
  | 'ready'
  | 'initialized'
  | 'live'
  | 'complete'
  | 'error'
  | 'failed'
  | 'blocked'
  | 'idle'
  | 'queued'
  | 'empty'
  | 'rejected'
  | 'expired';

/** Risk level keys shared by approval cards and operator review surfaces. */
export type SharedRiskKey = 'low' | 'medium' | 'high';

function buildToneMap(): Readonly<Record<SharedStatusKey, StatusTone>> {
  const groups: readonly (readonly [StatusTone, string])[] = [
    ['info', 'running active submitting initializing mounting proxy-ready streaming waiting-root'],
    ['neutral', 'waiting-resource pending awaiting-approval'],
    ['success', 'done passed approved ready initialized live complete'],
    ['destructive', 'error failed blocked'],
    ['muted', 'idle queued empty rejected expired'],
  ];
  const out = {} as Record<SharedStatusKey, StatusTone>;
  for (const [tone, keys] of groups) {
    for (const k of keys.split(' ')) out[k as SharedStatusKey] = tone;
  }
  return Object.freeze(out);
}

/** Authoritative status-to-tone map shared across Fresh-UI agent surfaces. */
export const STATUS_TONE_BY_KEY: Readonly<Record<SharedStatusKey, StatusTone>> = buildToneMap();

/** Authoritative risk-to-tone map (`low` -> neutral, `medium` -> warning, `high` -> destructive). */
export const RISK_TONE_BY_LEVEL: Readonly<Record<SharedRiskKey, StatusTone>> = {
  low: 'neutral',
  medium: 'warning',
  high: 'destructive',
} as const;

/** Resolve the canonical {@link StatusTone} for a status string (defaults to `'muted'`). */
export function resolveStatusTone(status: string | undefined): StatusTone {
  if (!status) return 'muted';
  const k = status.trim().toLowerCase() as SharedStatusKey;
  return Object.hasOwn(STATUS_TONE_BY_KEY, k) ? STATUS_TONE_BY_KEY[k] : 'muted';
}

/** Resolve the canonical {@link StatusTone} for a risk level (defaults to `'warning'`). */
export function resolveRiskTone(risk: string | undefined): StatusTone {
  if (!risk) return 'warning';
  const k = risk.trim().toLowerCase() as SharedRiskKey;
  return Object.hasOwn(RISK_TONE_BY_LEVEL, k) ? RISK_TONE_BY_LEVEL[k] : 'warning';
}
