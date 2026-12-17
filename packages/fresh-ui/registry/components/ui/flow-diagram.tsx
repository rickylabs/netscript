/**
 * @component FlowDiagram
 * @layer 2
 * @depends theme-seed cn
 * @description Copy-owned declarative node-and-edge flow diagram rendered with semantic `--ns-*`
 * tokens and zero external graph dependencies.
 */

import type { HTMLAttributes, VNode } from 'preact';
import { Icon, type IconName, resolveStatusTone } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';

/** Visual status hint for a flow diagram node. */
export type FlowDiagramNodeStatus = 'idle' | 'active' | 'done' | 'error';

/** Aggregate lifecycle state of a {@link FlowDiagram}. */
export type FlowDiagramState = 'running' | 'done' | 'error';

/** Single declarative node rendered by {@link FlowDiagram}. */
export interface FlowDiagramNode {
  /** Stable unique node identifier referenced by edges. */
  readonly id: string;
  /** Primary display label. */
  readonly label: string;
  /** Optional secondary subtitle or role tag. */
  readonly subtitle?: string;
  /** Optional lifecycle status (defaults to `'idle'`). */
  readonly status?: FlowDiagramNodeStatus;
  /** Optional formatted stage duration (e.g. `'1.4 s'`). */
  readonly duration?: string;
}

/** Directed connection between two {@link FlowDiagramNode} entries. */
export interface FlowDiagramEdge {
  /** Optional stable edge identifier. */
  readonly id?: string;
  /** Source node ID. */
  readonly from: string;
  /** Target node ID. */
  readonly to: string;
  /** Optional short transition label. */
  readonly label?: string;
}

/** Props for {@link FlowDiagram}. */
export interface FlowDiagramProps extends Omit<HTMLAttributes<HTMLElement>, 'class' | 'title'> {
  /** Ordered list of diagram nodes. */
  readonly nodes: readonly FlowDiagramNode[];
  /** Directed edges connecting nodes by ID. */
  readonly edges?: readonly FlowDiagramEdge[];
  /** Layout flow orientation (defaults to `'horizontal'`). */
  readonly direction?: 'horizontal' | 'vertical';
  /** Optional accessible caption/title rendered above the diagram. */
  readonly title?: string;
  /** Optional summary text overriding the derived progress summary (e.g. `'4 of 4 passed · 19.4 s'`). */
  readonly summary?: string;
  /** Optional explicit aggregate state overriding status derivation from `nodes`. */
  readonly state?: FlowDiagramState;
  /** Optional selection callback invoked when an operator activates a node. */
  readonly onSelectNode?: (nodeId: string) => void;
  /** Optional additional class name. */
  readonly class?: string;
}

const NODE_LABELS: Readonly<Record<FlowDiagramNodeStatus, string>> = {
  done: 'Passed',
  active: 'Running',
  error: 'Failed',
  idle: 'Queued',
};

const NODE_ICONS: Readonly<Record<FlowDiagramNodeStatus, IconName>> = {
  done: 'circle-check',
  active: 'loader-circle',
  error: 'circle-alert',
  idle: 'circle',
};

const DIAGRAM_LABELS: Readonly<Record<FlowDiagramState, string>> = {
  running: 'Running',
  done: 'Passed',
  error: 'Failed',
};

const DIAGRAM_ICONS: Readonly<Record<FlowDiagramState, IconName>> = {
  running: 'loader-circle',
  done: 'circle-check',
  error: 'circle-alert',
};

const LEGEND_ORDER: readonly FlowDiagramNodeStatus[] = ['done', 'active', 'error', 'idle'];
const S = 'flow-diagram';

function deriveState(nodes: readonly FlowDiagramNode[]): FlowDiagramState {
  if (nodes.some((n) => (n.status ?? 'idle') === 'error')) return 'error';
  if (nodes.length > 0 && nodes.every((n) => (n.status ?? 'idle') === 'done')) return 'done';
  return 'running';
}

/** Renders a deterministic, keyboard-accessible flow diagram from typed node and edge lists. */
export function FlowDiagram({
  nodes,
  edges = [],
  direction = 'horizontal',
  title,
  summary,
  state: explicitState,
  onSelectNode,
  class: className,
  ...props
}: FlowDiagramProps): VNode {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const horizontal = direction === 'horizontal';
  const diagramState = explicitState ?? deriveState(nodes);
  const doneCount = nodes.filter((n) => (n.status ?? 'idle') === 'done').length;
  const resolvedSummary = summary ??
    (nodes.length > 0 ? `${doneCount} of ${nodes.length} passed` : '');
  const present = new Set<FlowDiagramNodeStatus>(nodes.map((n) => n.status ?? 'idle'));
  const legendStatuses = LEGEND_ORDER.filter((s) => present.has(s));

  return (
    <figure
      {...props}
      class={cn('ns-flow-diagram', className)}
      data-scope={S}
      data-part='root'
      data-direction={direction}
      data-state={diagramState}
    >
      <figcaption class='ns-flow-diagram__header' data-scope={S} data-part='header'>
        <div class='ns-flow-diagram__heading'>
          {title
            ? (
              <span class='ns-flow-diagram__title' data-scope={S} data-part='title'>
                {title}
              </span>
            )
            : null}
          {resolvedSummary
            ? (
              <span class='ns-flow-diagram__summary' data-scope={S} data-part='summary'>
                {resolvedSummary}
              </span>
            )
            : null}
        </div>
        <span
          class='ns-flow-diagram__status-badge'
          data-scope={S}
          data-part='status-badge'
          data-state={diagramState}
          data-tone={resolveStatusTone(diagramState)}
        >
          <span
            class='ns-flow-diagram__node-icon'
            data-scope={S}
            data-part='badge-icon'
            data-status={diagramState === 'running' ? 'active' : diagramState}
            aria-hidden='true'
          >
            <Icon name={DIAGRAM_ICONS[diagramState]} size={13} />
          </span>
          {DIAGRAM_LABELS[diagramState]}
        </span>
      </figcaption>

      <ol
        class='ns-flow-diagram__nodes'
        data-scope={S}
        data-part='nodes'
        data-direction={direction}
      >
        {nodes.map((node, index) => {
          const status = node.status ?? 'idle';
          const outgoing = edges.filter((e) => e.from === node.id && byId.has(e.to));
          const hasConnector = outgoing.length > 0 || index < nodes.length - 1;
          const inner = (
            <>
              <div class='ns-flow-diagram__node-head' data-scope={S} data-part='node-head'>
                <span
                  class='ns-flow-diagram__node-icon'
                  data-scope={S}
                  data-part='node-icon'
                  data-status={status}
                  aria-hidden='true'
                >
                  <Icon name={NODE_ICONS[status]} size={15} />
                </span>
                {node.duration
                  ? (
                    <span
                      class='ns-flow-diagram__node-duration'
                      data-scope={S}
                      data-part='node-duration'
                    >
                      {node.duration}
                    </span>
                  )
                  : null}
              </div>
              <span
                class='ns-flow-diagram__node-status'
                data-scope={S}
                data-part='node-status'
                data-status={status}
                data-tone={resolveStatusTone(status)}
              >
                {NODE_LABELS[status]}
              </span>
              <span class='ns-flow-diagram__node-label' data-scope={S} data-part='node-label'>
                {node.label}
              </span>
              {node.subtitle
                ? (
                  <span
                    class='ns-flow-diagram__node-subtitle'
                    data-scope={S}
                    data-part='node-subtitle'
                  >
                    {node.subtitle}
                  </span>
                )
                : null}
            </>
          );

          return (
            <li
              key={node.id}
              class='ns-flow-diagram__node-item'
              data-scope={S}
              data-part='node-item'
              data-node-id={node.id}
              data-status={status}
              data-direction={direction}
            >
              {onSelectNode
                ? (
                  <button
                    type='button'
                    class='ns-flow-diagram__node'
                    data-scope={S}
                    data-part='node'
                    data-status={status}
                    data-interactive='true'
                    onClick={() => onSelectNode(node.id)}
                  >
                    {inner}
                  </button>
                )
                : (
                  <div
                    class='ns-flow-diagram__node'
                    data-scope={S}
                    data-part='node'
                    data-status={status}
                  >
                    {inner}
                  </div>
                )}
              {hasConnector
                ? (
                  <span
                    aria-hidden='true'
                    class='ns-flow-diagram__connector'
                    data-scope={S}
                    data-part='connector'
                    data-direction={direction}
                  >
                    {horizontal ? <Icon name='arrow-right' size={14} /> : (
                      <>
                        <span class='ns-flow-diagram__rail-stem' />
                        <Icon name='chevron-down' size={13} />
                      </>
                    )}
                    {outgoing[0]?.label
                      ? <span class='ns-flow-diagram__connector-label'>{outgoing[0].label}</span>
                      : null}
                  </span>
                )
                : null}
            </li>
          );
        })}
      </ol>

      {legendStatuses.length > 0
        ? (
          <ul
            class='ns-flow-diagram__legend'
            data-scope={S}
            data-part='legend'
            aria-label='Stage status legend'
          >
            {legendStatuses.map((status) => (
              <li
                key={status}
                class='ns-flow-diagram__legend-item'
                data-scope={S}
                data-part='legend-item'
                data-status={status}
                data-tone={resolveStatusTone(status)}
              >
                <span
                  class='ns-flow-diagram__legend-icon'
                  data-status={status}
                  aria-hidden='true'
                >
                  <Icon name={NODE_ICONS[status]} size={13} />
                </span>
                <span>{NODE_LABELS[status]}</span>
              </li>
            ))}
          </ul>
        )
        : null}

      {edges.length > 0
        ? (
          <ul class='ns-flow-diagram__edges' data-scope={S} data-part='edges'>
            {edges.map((edge, idx) => (
              <li
                key={edge.id ?? `${edge.from}-${edge.to}-${idx}`}
                class='ns-flow-diagram__edge'
                data-scope={S}
                data-part='edge'
              >
                {byId.get(edge.from)?.label ?? edge.from} → {byId.get(edge.to)?.label ?? edge.to}
                {edge.label ? ` (${edge.label})` : ''}
              </li>
            ))}
          </ul>
        )
        : null}
    </figure>
  );
}
