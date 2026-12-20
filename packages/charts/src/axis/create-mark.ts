import {
  type ComponentChildren,
  createElement,
  Fragment,
  type FunctionComponent,
  isValidElement,
  toChildArray,
  type VNode,
} from 'preact';
import type { ChartContent, MarkStyle } from '../domain/content.ts';
import type { AxisMessages } from '../domain/messages.ts';
import type { Position } from '../domain/rows.ts';
import type { ChartModel } from '../model/chart-model.ts';
import type { Column } from '../model/point.ts';
import type { ModelMark } from '../model/series.ts';
import { variables } from '../runtime/style.ts';

/**
 * What a mark gets from its chart.
 *
 * @example
 * ```tsx
 * import { createMark, type MarkContext } from '@netscript/charts';
 *
 * const middle = (chart: MarkContext, from: Date, to: Date) => <i style={chart.range(from, to)} />;
 * export const Holidays = createMark<{ from: Date; to: Date }>(
 *   'holidays',
 *   ({ chart, from, to }) => middle(chart, from, to),
 * );
 * ```
 */
export interface MarkContext {
  /** Unique in the page. Start every id of the mark with it. */
  readonly id: string;
  /** The style for a position on the axes. Without `y`, the mark keeps its height. */
  place(x: Position | undefined, y?: number): MarkStyle;
  /** The style for a part of the horizontal axis. */
  range(from: Position, to: Position): MarkStyle;
}

/** What the marks of the package get in addition. */
export interface AxisContext extends MarkContext {
  readonly model: ChartModel;
  readonly messages: AxisMessages;
  /** The row of text above the plot that belongs to the mark. */
  readonly above: number;
  /** Show another part of the axis. `moving` is true while a finger or a pointer is down. */
  show(view: readonly [Position, Position], moving: boolean): void;
}

/**
 * A mark that a chart can hold.
 *
 * @example
 * ```tsx
 * import { type ChartMark, createMark } from '@netscript/charts';
 *
 * export const Release: ChartMark<{ at: Date }> = createMark<{ at: Date }>(
 *   'release',
 *   ({ chart, at }) => <i class='release' style={chart.place(at)} />,
 * );
 * ```
 */
export type ChartMark<Props> = (props: Props) => ChartContent;

/** How a chart reads and draws a mark. */
interface MarkDefinition {
  readonly kind: string;
  /** `plot` draws over the grid, `below` gets a row under the axis. */
  readonly slot?: 'plot' | 'below';
  readonly draw?: (props: object, chart: AxisContext, key: number) => ComponentChildren;
  readonly rows?: ReadRows<object>;
}

/** What a mark needs to add rows to the table. */
export interface TableContext extends Pick<AxisContext, 'model' | 'messages'> {
  readonly columns: readonly Column[];
  /** The content of a cell. A missing value has a dash, and a screen reader says that it is missing. */
  cell(value: unknown): ComponentChildren;
}

/** More rows for the table. Each one stands after the row with its index. */
type ReadRows<Props> = (props: Props, table: TableContext) => ReadonlyMap<number, VNode>;

const definitions = new WeakMap<object, MarkDefinition>();

/**
 * Make a mark of the package.
 *
 * @param name The name of the component. In small letters, it is the kind of the mark.
 * @param draw A component of its own, so it may use hooks. Series have none, the chart draws them.
 * @param rows Rows that the mark adds to the table.
 * @returns A component that only a chart can hold, because it has no axes anywhere else.
 */
export function markOf<Props extends object>(
  name: string,
  draw?: FunctionComponent<Props & { readonly chart: AxisContext }>,
  slot: MarkDefinition['slot'] = 'plot',
  kind: string = name.toLowerCase(),
  rows?: ReadRows<Props>,
): ChartMark<object> {
  const Mark = (_props: object): ChartContent => {
    throw new Error(
      `<${name}> stands outside a chart. Put it into the Root of a chart, or make the component ` +
        'around it with createMark().',
    );
  };
  definitions.set(Mark, {
    kind,
    slot,
    draw: draw && ((props, chart, key) => createElement(draw, { ...props as Props, chart, key })),
    rows: rows && ((props, table) => rows(props as Props, table)),
  });
  return Mark;
}

/**
 * Make a mark of an app. It follows every change of the axes without code of its own.
 *
 * @example
 * ```tsx
 * import { createMark } from '@netscript/charts';
 *
 * export const Release = createMark<{ at: Date; name: string }>(
 *   'release',
 *   ({ chart, at, name }) => <span class='release' style={chart.place(at)}>{name}</span>,
 * );
 * ```
 *
 * @param name The name in the message for a mark outside a chart.
 * @param draw Draws the mark. It is a component, so it may use hooks.
 * @returns A component to put inside a chart.
 */
export function createMark<Props extends object>(
  name: string,
  draw: (props: Props & { readonly chart: MarkContext }) => ChartContent,
): ChartMark<Props> {
  return markOf(name, draw, 'plot', 'own');
}

/** A mark inside a chart. */
export interface HeldMark extends ModelMark, Pick<MarkDefinition, 'slot' | 'draw' | 'rows'> {
  readonly marks?: readonly HeldMark[];
}

/** Read the marks of a chart from its children. */
export function heldMarks(children: ChartContent): HeldMark[] {
  return toChildArray(children).flatMap((child): HeldMark[] => {
    if (!isValidElement(child)) return [];
    const { type } = child;
    // Server code can be compiled to templates, which hold their children in `exprs`.
    const props: object & { children?: ChartContent; exprs?: ChartContent } = child.props;
    if (type === Fragment) return heldMarks(props.exprs ?? props.children);
    const definition = typeof type === 'function' ? definitions.get(type) : undefined;
    if (!definition) {
      const name = typeof type === 'string' ? type : type.displayName || type.name;
      throw new Error(
        `<${name}> is not a mark, and a chart only holds marks. Make it with createMark(), or put ` +
          'it beside the chart.',
      );
    }
    const { kind } = definition;
    const marks = kind === 'stack' || kind === 'group' ? heldMarks(props.children) : undefined;
    return [{ ...definition, props, marks }];
  });
}

const start = (name: '--u' | '--u0') => `calc((var(${name}) - var(--x0)) * var(--kx) * 100%)`;
const WIDTH = 'calc((var(--u1) - var(--u0)) * var(--kx) * 100%)';
const HEIGHT = 'calc((var(--v) - var(--y0)) * var(--ky) * 100%)';

/** The two functions with which a mark finds its place. */
export function places({ toX, toY }: ChartModel): Pick<MarkContext, 'place' | 'range'> {
  return {
    place(x, y): MarkStyle {
      return {
        position: 'absolute',
        insetInlineStart: x === undefined ? x : start('--u'),
        insetBlockEnd: y === undefined ? y : HEIGHT,
        ...variables({ '--u': x === undefined ? x : toX(x), '--v': y === undefined ? y : toY(y) }),
      };
    },
    range(from, to): MarkStyle {
      return {
        position: 'absolute',
        ...variables({ '--u0': toX(from), '--u1': toX(to) }),
        insetInlineStart: start('--u0'),
        inlineSize: WIDTH,
      };
    },
  };
}
