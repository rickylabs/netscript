/**
 * The closed, host-rendered DevTools element vocabulary and the typed deep-link grammar it
 * references. Panels return data in this vocabulary; the host maps it onto its own components.
 * The vocabulary grows only by host release.
 *
 * @module
 */

/**
 * Every {@linkcode DevToolsUiNode} discriminant.
 *
 * @example Check a node kind
 * ```ts
 * import { DEVTOOLS_UI_NODE_KINDS } from '@netscript/devtools-core';
 *
 * console.log(DEVTOOLS_UI_NODE_KINDS.includes('table')); // true
 * ```
 */
export const DEVTOOLS_UI_NODE_KINDS = [
  'stack',
  'text',
  'keyValue',
  'table',
  'badge',
  'link',
  'code',
] as const;

/**
 * Every {@linkcode DevToolsLink} target.
 *
 * @example Check a link target
 * ```ts
 * import { DEVTOOLS_LINK_TARGETS } from '@netscript/devtools-core';
 *
 * console.log(DEVTOOLS_LINK_TARGETS.includes('aspire.trace')); // true
 * ```
 */
export const DEVTOOLS_LINK_TARGETS = [
  'aspire.resource',
  'aspire.consoleLogs',
  'aspire.structuredLogs',
  'aspire.trace',
  'aspire.metric',
  'scalar.operation',
  'scalar.model',
  'external',
] as const;

/**
 * A typed deep-link target. Filtered Aspire views (`?filters=`) are deliberately not
 * representable. URL construction is not part of this type; the host resolves links against the
 * discovered dashboard and API-docs base URLs.
 *
 * @example A deep link to one trace
 * ```ts
 * import type { DevToolsLink } from '@netscript/devtools-core';
 *
 * const link: DevToolsLink = { target: 'aspire.trace', traceId: '4bf92f3577b34da6' };
 * console.log(link.target);
 * ```
 */
export type DevToolsLink =
  | {
    /** Aspire resource view. */
    readonly target: 'aspire.resource';
    /** Resource name. */
    readonly resource: string;
  }
  | {
    /** Aspire console logs for one resource. */
    readonly target: 'aspire.consoleLogs';
    /** Resource name. */
    readonly resource: string;
  }
  | {
    /** Aspire structured logs, optionally narrowed to a trace. */
    readonly target: 'aspire.structuredLogs';
    /** Resource name. */
    readonly resource?: string;
    /** Trace id. */
    readonly traceId?: string;
    /** Span id. */
    readonly spanId?: string;
    /** Minimum log level. */
    readonly logLevel?: 'error' | 'warn' | 'info' | 'debug' | 'trace';
  }
  | {
    /** Aspire trace detail. */
    readonly target: 'aspire.trace';
    /** Trace id. */
    readonly traceId: string;
    /** Span id. */
    readonly spanId?: string;
  }
  | {
    /** Aspire metric instrument. */
    readonly target: 'aspire.metric';
    /** Resource name. */
    readonly resource: string;
    /** Meter name. */
    readonly meter: string;
    /** Instrument name. */
    readonly instrument: string;
  }
  | {
    /** Scalar API operation. */
    readonly target: 'scalar.operation';
    /** Operation tag. */
    readonly tag: string;
    /** HTTP method. */
    readonly method: string;
    /** Operation path. */
    readonly path: string;
  }
  | {
    /** Scalar schema model. */
    readonly target: 'scalar.model';
    /** Model slug. */
    readonly slug: string;
  }
  | {
    /** An external absolute URL. */
    readonly target: 'external';
    /** Absolute URL. */
    readonly href: string;
  };

/**
 * The narrow subset of nodes allowed inside a table cell.
 *
 * @example A status badge cell
 * ```ts
 * import type { DevToolsCell } from '@netscript/devtools-core';
 *
 * const cell: DevToolsCell = { kind: 'badge', text: 'failed', tone: 'error' };
 * console.log(cell.kind);
 * ```
 */
export type DevToolsCell =
  | {
    /** Plain text cell. */
    readonly kind: 'text';
    /** Cell text. */
    readonly text: string;
    /** Text tone. */
    readonly tone?: 'default' | 'muted' | 'danger';
  }
  | {
    /** Status badge cell. */
    readonly kind: 'badge';
    /** Badge text. */
    readonly text: string;
    /** Badge tone. */
    readonly tone: 'ok' | 'warn' | 'error';
  }
  | {
    /** Deep-link cell. */
    readonly kind: 'link';
    /** Link target. */
    readonly link: DevToolsLink;
    /** Link label. */
    readonly label: string;
  }
  | {
    /** Inline code cell. */
    readonly kind: 'code';
    /** Code text. */
    readonly text: string;
  };

/**
 * One node of a server-rendered DevTools panel. This closed vocabulary, not plugin-supplied
 * renderers, is the visual extension seam.
 *
 * @example A table with a status badge and a trace link
 * ```ts
 * import type { DevToolsUiNode } from '@netscript/devtools-core';
 *
 * const node: DevToolsUiNode = {
 *   kind: 'table',
 *   columns: ['Execution', 'Status', 'Trace'],
 *   rows: [[
 *     { kind: 'code', text: 'exec-42' },
 *     { kind: 'badge', text: 'failed', tone: 'error' },
 *     { kind: 'link', label: 'Open trace', link: { target: 'aspire.trace', traceId: 'abc123' } },
 *   ]],
 *   emptyText: 'No executions yet.',
 * };
 * console.log(node.kind);
 * ```
 */
export type DevToolsUiNode =
  | {
    /** Layout container. */
    readonly kind: 'stack';
    /** Main axis; defaults to `'column'`. */
    readonly direction?: 'row' | 'column';
    /** Child nodes. */
    readonly children: readonly DevToolsUiNode[];
  }
  | {
    /** Paragraph text. */
    readonly kind: 'text';
    /** Text content. */
    readonly text: string;
    /** Text tone. */
    readonly tone?: 'default' | 'muted' | 'danger';
  }
  | {
    /** Key/value list. */
    readonly kind: 'keyValue';
    /** Entries in display order. */
    readonly entries: readonly { readonly key: string; readonly value: string }[];
  }
  | {
    /** Data table. */
    readonly kind: 'table';
    /** Column headers. */
    readonly columns: readonly string[];
    /** Rows of cells; cells are nodes, not strings. */
    readonly rows: readonly (readonly DevToolsCell[])[];
    /** Text shown when there are no rows. */
    readonly emptyText?: string;
  }
  | {
    /** Status badge. */
    readonly kind: 'badge';
    /** Badge text. */
    readonly text: string;
    /** Badge tone. */
    readonly tone: 'ok' | 'warn' | 'error';
  }
  | {
    /** Deep link. */
    readonly kind: 'link';
    /** Link target. */
    readonly link: DevToolsLink;
    /** Link label. */
    readonly label: string;
  }
  | {
    /** Code block; every mutation surface renders its CLI-equivalent line with it. */
    readonly kind: 'code';
    /** Code text. */
    readonly text: string;
    /** Highlight language. */
    readonly lang?: 'shell' | 'json' | 'ts';
  };
