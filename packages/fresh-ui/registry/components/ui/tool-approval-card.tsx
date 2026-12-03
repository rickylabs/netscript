/**
 * @component ToolApprovalCard
 * @layer 2
 * @depends theme-seed cn
 * @description Copy-owned confirmation card for single-use, server-minted A2UI Approval Intents.
 */

import type { JSX, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';

/** Lifecycle state of an approval confirmation card. */
export type ToolApprovalState = 'pending' | 'submitting' | 'approved' | 'rejected' | 'expired';

/** Risk level styling hint for a pending approval operation. */
export type ToolApprovalRisk = 'low' | 'medium' | 'high';

/** Props for {@link ToolApprovalCard}. */
export interface ToolApprovalCardProps
  extends Omit<JSX.HTMLAttributes<HTMLElement>, 'class' | 'title'> {
  /** Server-minted single-use Approval Intent identifier. */
  readonly intentId: string;
  /** Human-readable operation identifier (e.g. `deployments.rollback`). */
  readonly operation: string;
  /** Concise summary of the side effect awaiting user approval. */
  readonly summary: string;
  /** Optional target resource label shown alongside the operation. */
  readonly resourceLabel?: string;
  /** Optional ISO-8601 expiry timestamp displayed for operator visibility. */
  readonly expiresAt?: string;
  /** Current lifecycle state (defaults to `'pending'`). */
  readonly state?: ToolApprovalState;
  /** Risk level indicator (defaults to `'medium'`). */
  readonly risk?: ToolApprovalRisk;
  /** Label for the approve button (defaults to `'Approve'`). */
  readonly approveLabel?: string;
  /** Label for the reject button (defaults to `'Reject'`). */
  readonly rejectLabel?: string;
  /** Invoked when the operator clicks Approve on a `'pending'` intent. */
  readonly onApprove?: (intentId: string) => void | Promise<void>;
  /** Invoked when the operator clicks Reject on a `'pending'` intent. */
  readonly onReject?: (intentId: string) => void | Promise<void>;
  /** Optional additional class name. */
  readonly class?: string;
}

const STATE_BADGE_LABELS: Readonly<Record<ToolApprovalState, string>> = {
  pending: 'Approval required',
  submitting: 'Submitting…',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
};

const RISK_ACCENTS: Readonly<Record<ToolApprovalRisk, string>> = {
  low: 'var(--ns-border)',
  medium: 'var(--ns-warning, var(--ns-accent))',
  high: 'var(--ns-danger, var(--ns-destructive, #dc2626))',
};

/**
 * Renders a self-contained approval card for atomic server-minted Approval Intents.
 */
export function ToolApprovalCard({
  intentId,
  operation,
  summary,
  resourceLabel,
  expiresAt,
  state = 'pending',
  risk = 'medium',
  approveLabel = 'Approve',
  rejectLabel = 'Reject',
  onApprove,
  onReject,
  class: className,
  ...props
}: ToolApprovalCardProps): VNode {
  const actionable = state === 'pending';

  return (
    <section
      {...props}
      class={cn('ns-tool-approval-card', className)}
      data-scope='tool-approval-card'
      data-part='root'
      data-state={state}
      data-risk={risk}
      aria-label={`Approval request for ${operation}`}
      style={{
        display: 'grid',
        gap: '0.75rem',
        padding: '1rem',
        borderRadius: 'var(--ns-radius-lg)',
        border: '1px solid var(--ns-border)',
        borderInlineStart: `3px solid ${RISK_ACCENTS[risk]}`,
        background: 'var(--ns-surface-raised)',
        color: 'var(--ns-fg)',
        fontFamily: 'var(--ns-font-sans)',
      }}
    >
      <header
        data-scope='tool-approval-card'
        data-part='header'
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        <strong
          data-scope='tool-approval-card'
          data-part='operation'
          style={{ fontFamily: 'var(--ns-font-mono)', fontSize: '0.875rem' }}
        >
          {operation}
        </strong>
        <span
          data-scope='tool-approval-card'
          data-part='status'
          style={{
            fontSize: '0.75rem',
            padding: '0.125rem 0.5rem',
            borderRadius: 'var(--ns-radius-sm)',
            border: '1px solid var(--ns-border)',
            color: 'var(--ns-fg-muted)',
          }}
        >
          {STATE_BADGE_LABELS[state]}
        </span>
      </header>
      <p
        data-scope='tool-approval-card'
        data-part='summary'
        style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5 }}
      >
        {summary}
      </p>
      <div
        data-scope='tool-approval-card'
        data-part='meta'
        style={{
          display: 'flex',
          gap: '0.75rem',
          flexWrap: 'wrap',
          fontSize: '0.75rem',
          color: 'var(--ns-fg-muted)',
        }}
      >
        <span>Intent: {intentId}</span>
        {resourceLabel ? <span>Target: {resourceLabel}</span> : null}
        {expiresAt ? <span>Expires: {expiresAt}</span> : null}
      </div>
      <div
        data-scope='tool-approval-card'
        data-part='actions'
        style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}
      >
        <button
          type='button'
          data-scope='tool-approval-card'
          data-part='reject'
          disabled={!actionable}
          onClick={() => onReject?.(intentId)}
          style={{
            padding: '0.375rem 0.75rem',
            borderRadius: 'var(--ns-radius-md)',
            border: '1px solid var(--ns-border)',
            background: 'var(--ns-surface)',
            color: 'var(--ns-fg)',
            cursor: actionable ? 'pointer' : 'not-allowed',
            opacity: actionable ? 1 : 0.6,
          }}
        >
          {rejectLabel}
        </button>
        <button
          type='button'
          data-scope='tool-approval-card'
          data-part='approve'
          disabled={!actionable}
          onClick={() => onApprove?.(intentId)}
          style={{
            padding: '0.375rem 0.75rem',
            borderRadius: 'var(--ns-radius-md)',
            border: '1px solid var(--ns-accent)',
            background: 'var(--ns-accent)',
            color: 'var(--ns-accent-fg)',
            cursor: actionable ? 'pointer' : 'not-allowed',
            opacity: actionable ? 1 : 0.6,
          }}
        >
          {approveLabel}
        </button>
      </div>
    </section>
  );
}
