/**
 * @component FlowDiagram
 * @layer 2
 * @depends theme-seed cn
 * @description Copy-owned declarative node-and-edge flow diagram rendered with semantic `--ns-*`
 * tokens and zero external graph dependencies.
 */

import type { JSX, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';

/** Visual status hint for a flow diagram node. */
export type FlowDiagramNodeStatus = 'idle' | 'active' | 'done' | 'error';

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
export interface FlowDiagramProps extends Omit<JSX.HTMLAttributes<HTMLElement>, 'class' | 'title'> {
  /** Ordered list of diagram nodes. */
  readonly nodes: readonly FlowDiagramNode[];
  /** Directed edges connecting nodes by ID. */
  readonly edges?: readonly FlowDiagramEdge[];
  /** Layout flow orientation (defaults to `'horizontal'`). */
  readonly direction?: 'horizontal' | 'vertical';
  /** Optional accessible caption/title rendered above the diagram. */
  readonly title?: string;
  /** Optional selection callback invoked when an operator activates a node. */
  readonly onSelectNode?: (nodeId: string) => void;
  /** Optional additional class name. */
  readonly class?: string;
}

const NODE_BORDER_BY_STATUS: Readonly<Record<FlowDiagramNodeStatus, string>> = {
  idle: 'var(--ns-border)',
  active: 'var(--ns-accent)',
  done: 'var(--ns-success, var(--ns-accent))',
  error: 'var(--ns-danger, var(--ns-destructive, #dc2626))',
};

/**
 * Renders a deterministic, keyboard-accessible flow diagram from typed node and edge lists.
 */
export function FlowDiagram({
  nodes,
  edges = [],
  direction = 'horizontal',
  title,
  onSelectNode,
  class: className,
  ...props
}: FlowDiagramProps): VNode {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const horizontal = direction === 'horizontal';

  return (
    <figure
      {...props}
      class={cn('ns-flow-diagram', className)}
      data-scope='flow-diagram'
      data-part='root'
      data-direction={direction}
      style={{
        margin: 0,
        padding: '1rem',
        borderRadius: 'var(--ns-radius-lg)',
        border: '1px solid var(--ns-border)',
        background: 'var(--ns-surface)',
        color: 'var(--ns-fg)',
        fontFamily: 'var(--ns-font-sans)',
      }}
    >
      {title
        ? (
          <figcaption
            data-scope='flow-diagram'
            data-part='title'
            style={{
              marginBottom: '0.75rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              color: 'var(--ns-fg)',
            }}
          >
            {title}
          </figcaption>
        )
        : null}
      <ol
        data-scope='flow-diagram'
        data-part='nodes'
        style={{
          display: 'flex',
          flexDirection: horizontal ? 'row' : 'column',
          flexWrap: horizontal ? 'wrap' : 'nowrap',
          alignItems: horizontal ? 'center' : 'stretch',
          gap: '0.75rem',
          listStyle: 'none',
          margin: 0,
          padding: 0,
        }}
      >
        {nodes.map((node, index) => {
          const status = node.status ?? 'idle';
          const outgoing = edges.filter((edge) => edge.from === node.id && byId.has(edge.to));
          const cardStyle = {
            display: 'grid',
            gap: '0.25rem',
            padding: '0.625rem 0.875rem',
            minWidth: '8rem',
            borderRadius: 'var(--ns-radius-md)',
            border: `1px solid ${NODE_BORDER_BY_STATUS[status]}`,
            background: 'var(--ns-surface-raised)',
            color: 'var(--ns-fg)',
            textAlign: 'left' as const,
            cursor: onSelectNode ? 'pointer' : 'default',
          };
          const inner = (
            <>
              <span
                data-scope='flow-diagram'
                data-part='node-label'
                style={{ fontSize: '0.875rem', fontWeight: 600 }}
              >
                {node.label}
              </span>
              {node.subtitle
                ? (
                  <span
                    data-scope='flow-diagram'
                    data-part='node-subtitle'
                    style={{ fontSize: '0.75rem', color: 'var(--ns-fg-muted)' }}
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
              data-scope='flow-diagram'
              data-part='node-item'
              data-node-id={node.id}
              data-status={status}
              style={{
                display: 'flex',
                flexDirection: horizontal ? 'row' : 'column',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              {onSelectNode
                ? (
                  <button
                    type='button'
                    data-scope='flow-diagram'
                    data-part='node'
                    onClick={() => onSelectNode(node.id)}
                    style={cardStyle}
                  >
                    {inner}
                  </button>
                )
                : (
                  <div data-scope='flow-diagram' data-part='node' style={cardStyle}>
                    {inner}
                  </div>
                )}
              {outgoing.length > 0 || index < nodes.length - 1
                ? (
                  <span
                    aria-hidden='true'
                    data-scope='flow-diagram'
                    data-part='connector'
                    style={{ fontSize: '0.75rem', color: 'var(--ns-fg-muted)' }}
                  >
                    {outgoing[0]?.label
                      ? `${horizontal ? '→' : '↓'} ${outgoing[0].label}`
                      : horizontal
                      ? '→'
                      : '↓'}
                  </span>
                )
                : null}
            </li>
          );
        })}
      </ol>
      {edges.length > 0
        ? (
          <ul
            data-scope='flow-diagram'
            data-part='edges'
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.5rem',
              listStyle: 'none',
              margin: '0.75rem 0 0',
              padding: 0,
              fontSize: '0.75rem',
              color: 'var(--ns-fg-muted)',
            }}
          >
            {edges.map((edge, index) => (
              <li
                key={edge.id ?? `${edge.from}-${edge.to}-${index}`}
                data-scope='flow-diagram'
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
