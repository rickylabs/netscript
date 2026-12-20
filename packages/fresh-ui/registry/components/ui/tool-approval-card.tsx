/**
 * @component ToolApprovalCard
 * @layer 2
 * @depends theme-seed cn
 * @description Copy-owned confirmation card for single-use, server-minted A2UI Approval Intents.
 * With `actions`, the app brings its own controls, such as a form for each answer.
 */

import type { ComponentChildren, HTMLAttributes, VNode } from 'preact';
import { Icon, resolveRiskTone, resolveStatusTone } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';

/** Lifecycle state of an approval confirmation card. */
export type ToolApprovalState = 'pending' | 'submitting' | 'approved' | 'rejected' | 'expired';

/** Risk level styling hint for a pending approval operation. */
export type ToolApprovalRisk = 'low' | 'medium' | 'high';

/** Inline summary segment allowing technical identifiers to stay unbroken across line wraps. */
export type ToolApprovalSummarySegment = string | { readonly code: string };

/** What a {@link ToolApprovalCard} shows, whoever brings its controls. */
interface ToolApprovalCardContent
  extends Omit<HTMLAttributes<HTMLElement>, 'class' | 'role' | 'title' | 'children'> {
  /** Human-readable operation identifier (e.g. `deployments.rollback`). */
  readonly operation: string;
  /** Concise summary of the side effect awaiting user approval. */
  readonly summary: string | readonly ToolApprovalSummarySegment[];
  /** Optional target resource label shown alongside the operation. */
  readonly resourceLabel?: string;
  /** Optional term label for the target row (defaults to `'Target'`). */
  readonly resourceTerm?: string;
  /** Optional ISO-8601 expiry timestamp displayed for operator visibility. */
  readonly expiresAt?: string;
  /** More about the request below the summary, such as the text that will be saved. */
  readonly children?: ComponentChildren;
  /** Optional in-card consequence footnote rendered below actions. */
  readonly footnote?: string;
  /** Optional server-verified operator or principal who resolved the intent. */
  readonly resolvedBy?: string;
  /** Optional server-verified ISO-8601 resolution timestamp. */
  readonly resolvedAt?: string;
  /** Optional server-minted audit log identifier for terminal states. */
  readonly auditId?: string;
  /** Current lifecycle state (defaults to `'pending'`). */
  readonly state?: ToolApprovalState;
  /** Risk level indicator (defaults to `'medium'`). */
  readonly risk?: ToolApprovalRisk;
  /** Optional additional class name. */
  readonly class?: string;
}

/** The card brings its two buttons and reports the click. */
export interface ToolApprovalIntentProps extends ToolApprovalCardContent {
  /** Server-minted single-use Approval Intent identifier. */
  readonly intentId: string;
  readonly actions?: never;
  /** Label for the approve button (defaults to `'Approve'`). */
  readonly approveLabel?: string;
  /** Label for the reject button (defaults to `'Reject'`). */
  readonly rejectLabel?: string;
  /** Invoked when the operator clicks Approve on a `'pending'` intent. */
  readonly onApprove?: (intentId: string) => void | Promise<void>;
  /** Invoked when the operator clicks Reject on a `'pending'` intent. */
  readonly onReject?: (intentId: string) => void | Promise<void>;
}

/** The app brings the controls. They show while the state is `'pending'` or `'submitting'`. */
export interface ToolApprovalActionsProps extends ToolApprovalCardContent {
  /**
   * Controls for the answer, such as a form for each button. The card does not change them: disable
   * them while the state is `'submitting'`, or the answer can be sent twice.
   */
  readonly actions: ComponentChildren;
  readonly intentId?: never;
  readonly approveLabel?: never;
  readonly rejectLabel?: never;
  readonly onApprove?: never;
  readonly onReject?: never;
}

/** Props for {@link ToolApprovalCard}: either an intent or controls of the app. */
export type ToolApprovalCardProps = ToolApprovalIntentProps | ToolApprovalActionsProps;

const STATE_LABELS: Readonly<Record<ToolApprovalState, string>> = {
  pending: 'Awaiting approval',
  submitting: 'Submitting…',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
};

const RISK_LABELS: Readonly<Record<ToolApprovalRisk, string>> = {
  low: 'Low risk',
  medium: 'Medium risk',
  high: 'High risk',
};

const S = 'tool-approval-card';
const IDENT_SPLIT_RE = /(\b[a-z0-9]+(?:[._-][a-z0-9]+)+\b)/g;
const IDENT_TEST_RE = /^[a-z0-9]+(?:[._-][a-z0-9]+)+$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?Z$/;

function formatTimestamp(value: string): string {
  const m = ISO_UTC_RE.exec(value.trim());
  return m ? `${m[1]} UTC` : value;
}

function renderSummaryText(text: string, prefix: string): (string | VNode)[] {
  return text.split(IDENT_SPLIT_RE).filter((part) => part.length > 0).map((part, idx) =>
    IDENT_TEST_RE.test(part) && !/^\d+\.\d+$/.test(part)
      ? (
        <code
          key={`${prefix}-${idx}`}
          class='ns-tool-approval-card__code'
          data-scope={S}
          data-part='code'
        >
          {part}
        </code>
      )
      : part
  );
}

function renderSummary(
  summary: string | readonly ToolApprovalSummarySegment[],
): (string | VNode)[] {
  if (typeof summary === 'string') return renderSummaryText(summary, 's');
  const out: (string | VNode)[] = [];
  summary.forEach((seg, idx) => {
    if (typeof seg === 'string') {
      out.push(...renderSummaryText(seg, `t${idx}`));
    } else {
      out.push(
        <code
          key={`c-${idx}`}
          class='ns-tool-approval-card__code'
          data-scope={S}
          data-part='code'
        >
          {seg.code}
        </code>,
      );
    }
  });
  return out;
}

/** Renders a self-contained approval card for atomic server-minted Approval Intents. */
export function ToolApprovalCard({
  intentId,
  actions,
  operation,
  summary,
  resourceLabel,
  resourceTerm = 'Target',
  expiresAt,
  footnote,
  resolvedBy,
  resolvedAt,
  auditId,
  state = 'pending',
  risk = 'medium',
  approveLabel = 'Approve',
  rejectLabel = 'Reject',
  onApprove,
  onReject,
  children,
  class: className,
  ...props
}: ToolApprovalCardProps): VNode {
  const actionable = state === 'pending';
  const showActions = state === 'pending' || state === 'submitting';
  const hasMeta = Boolean(resourceLabel || intentId || expiresAt);
  const hasResolution = !showActions && Boolean(resolvedBy || resolvedAt || auditId);

  return (
    <section
      {...props}
      class={cn('ns-tool-approval-card', className)}
      data-scope={S}
      data-part='root'
      data-state={state}
      data-risk={risk}
      aria-label={`Approval request for ${operation}`}
    >
      <header class='ns-tool-approval-card__header' data-scope={S} data-part='header'>
        <div class='ns-tool-approval-card__identity' data-scope={S} data-part='identity'>
          <span
            class='ns-tool-approval-card__icon'
            data-scope={S}
            data-part='icon'
            data-risk={risk}
            aria-hidden='true'
          >
            <Icon name={risk === 'high' ? 'shield-alert' : 'wrench'} size={16} />
          </span>
          <strong class='ns-tool-approval-card__operation' data-scope={S} data-part='operation'>
            {operation}
          </strong>
        </div>

        <div class='ns-tool-approval-card__badges' data-scope={S} data-part='badges'>
          <span
            class='ns-tool-approval-card__badge'
            data-scope={S}
            data-part='risk-badge'
            data-risk={risk}
            data-tone={resolveRiskTone(risk)}
          >
            <span
              class='ns-tool-approval-card__badge-dot'
              data-scope={S}
              data-part='badge-dot'
              aria-hidden='true'
            />
            {RISK_LABELS[risk]}
          </span>
          <span
            class='ns-tool-approval-card__badge'
            data-scope={S}
            data-part='status-badge'
            data-status={state}
            data-tone={resolveStatusTone(state)}
          >
            <span
              class='ns-tool-approval-card__badge-dot'
              data-scope={S}
              data-part='badge-dot'
              aria-hidden='true'
            />
            {STATE_LABELS[state]}
          </span>
        </div>
      </header>

      <p class='ns-tool-approval-card__summary' data-scope={S} data-part='summary'>
        {renderSummary(summary)}
      </p>
      {children
        ? (
          <div class='ns-tool-approval-card__content' data-scope={S} data-part='content'>
            {children}
          </div>
        )
        : null}

      {hasMeta
        ? (
          <dl class='ns-tool-approval-card__meta' data-scope={S} data-part='meta'>
            {resourceLabel
              ? (
                <div class='ns-tool-approval-card__meta-item'>
                  <dt class='ns-tool-approval-card__meta-term'>{resourceTerm}</dt>
                  <dd class='ns-tool-approval-card__meta-value'>
                    <code class='ns-tool-approval-card__code' data-scope={S} data-part='resource'>
                      {resourceLabel}
                    </code>
                  </dd>
                </div>
              )
              : null}
            {intentId
              ? (
                <div class='ns-tool-approval-card__meta-item'>
                  <dt class='ns-tool-approval-card__meta-term'>Intent</dt>
                  <dd class='ns-tool-approval-card__meta-value'>
                    <code class='ns-tool-approval-card__code' data-scope={S} data-part='intent-id'>
                      {intentId}
                    </code>
                  </dd>
                </div>
              )
              : null}
            {expiresAt
              ? (
                <div class='ns-tool-approval-card__meta-item'>
                  <dt class='ns-tool-approval-card__meta-term'>Expires</dt>
                  <dd class='ns-tool-approval-card__meta-value'>
                    <time
                      class='ns-tool-approval-card__code'
                      data-scope={S}
                      data-part='expires'
                      dateTime={expiresAt}
                    >
                      {formatTimestamp(expiresAt)}
                    </time>
                  </dd>
                </div>
              )
              : null}
          </dl>
        )
        : null}

      {hasResolution
        ? (
          <div
            class='ns-tool-approval-card__resolution'
            data-scope={S}
            data-part='resolution'
            data-state={state}
          >
            {resolvedBy
              ? <span data-scope={S} data-part='resolution-actor'>{resolvedBy}</span>
              : null}
            {resolvedBy && (resolvedAt || auditId) ? <span aria-hidden='true'>·</span> : null}
            {resolvedAt
              ? (
                <time
                  class='ns-tool-approval-card__code'
                  data-scope={S}
                  data-part='resolution-time'
                  dateTime={resolvedAt}
                >
                  {formatTimestamp(resolvedAt)}
                </time>
              )
              : null}
            {resolvedAt && auditId ? <span aria-hidden='true'>·</span> : null}
            {auditId
              ? (
                <code
                  class='ns-tool-approval-card__code'
                  data-scope={S}
                  data-part='resolution-audit'
                >
                  {auditId}
                </code>
              )
              : null}
          </div>
        )
        : null}

      {showActions
        ? (
          <div class='ns-tool-approval-card__actions' data-scope={S} data-part='actions'>
            {intentId === undefined ? actions : (
              <>
                <button
                  type='button'
                  class='ns-tool-approval-card__btn'
                  data-scope={S}
                  data-part='reject'
                  disabled={!actionable}
                  onClick={() => onReject?.(intentId)}
                >
                  {rejectLabel}
                </button>
                <button
                  type='button'
                  class='ns-tool-approval-card__btn'
                  data-scope={S}
                  data-part='approve'
                  data-risk={risk}
                  data-state={state}
                  disabled={!actionable}
                  aria-busy={state === 'submitting' ? 'true' : undefined}
                  onClick={() => onApprove?.(intentId)}
                >
                  {state === 'submitting'
                    ? (
                      <span
                        class='ns-tool-approval-card__spinner'
                        data-scope={S}
                        data-part='spinner'
                        aria-hidden='true'
                      >
                        <Icon name='loader-circle' size={14} />
                      </span>
                    )
                    : null}
                  <span>{approveLabel}</span>
                </button>
              </>
            )}
          </div>
        )
        : null}
      {footnote
        ? (
          <p class='ns-tool-approval-card__footnote' data-scope={S} data-part='footnote'>
            {footnote}
          </p>
        )
        : null}
    </section>
  );
}
