import type { ComponentChildren, VNode } from 'preact';
import { useRef } from 'preact/hooks';
import type { MarkStyle } from '../domain/content.ts';
import { STATES_ENGLISH } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import { useChartId } from '../runtime/chart-id.ts';
import { safeHref } from '../runtime/href.ts';
import { useSameForm } from '../runtime/same-form.ts';
import { useMessages } from '../runtime/settings.ts';
import { Heading } from './heading.tsx';
import '../styles/base.sheet.ts';
import '../styles/figure.sheet.ts';

interface ChartFigureProps extends ChartProps {
  /** The question, for the stylesheets. */
  readonly chart: string;
  readonly form?: string;
  /** Whether the data has nothing to draw. */
  readonly empty: boolean;
  /** What tells this chart apart from the other ones of a page. */
  readonly content: unknown;
  readonly style?: MarkStyle;
  /** The drawing. It gets whether the chart is blank, and the id of the figure. */
  readonly children: (blank: boolean, id: string) => ComponentChildren;
  /** What stands below the drawing and is no part of it, such as a table. */
  readonly after?: (id: string) => ComponentChildren;
}

/** The frame of a chart without a time axis: the heading, the drawing, the state and the footer. */
export function ChartFigure(props: ChartFigureProps): VNode {
  const { chart, form, empty, content, style, children, after, title, footer } = props;
  const messages = useMessages(STATES_ENGLISH, props.messages);
  const root = useRef<HTMLElement>(null);
  useSameForm(root, title, form);
  const id = useChartId(root, title, props.id, () => [title, chart, form, content]);
  const wish = props.status ?? 'ready';
  const status = empty && wish === 'ready' ? 'empty' : wish;
  const blank = empty || status !== 'ready' && status !== 'partial';
  return (
    <figure
      ref={root}
      id={props.id && id}
      class='ns-plot'
      data-scope='plot'
      data-part='root'
      data-chart={chart}
      data-form={form}
      data-status={status}
      data-table={after && ''}
      aria-labelledby={`${id}t`}
      aria-busy={status === 'loading' || undefined}
      style={style}
    >
      <Heading {...props} id={id} blank={blank} />
      <div data-part='frame' aria-hidden={blank || undefined}>{children(blank, id)}</div>
      {status !== 'ready' && (
        <div data-part='message' role={status === 'unavailable' ? 'alert' : 'status'}>
          <bdi>{props.message ?? messages[status]}</bdi>
        </div>
      )}
      {footer && (
        <div data-part='footer'>
          <bdi>{footer}</bdi>
        </div>
      )}
      {!blank && after?.(id)}
    </figure>
  );
}

/** The name of a row. An address makes it a link, which works before a script runs. */
export function RowName(
  { href, blank, children }: {
    readonly href?: string;
    /** A screen reader does not get to the links of a chart without data. */
    readonly blank?: boolean;
    readonly children: string;
  },
): VNode {
  const address = blank ? undefined : safeHref(href);
  const Name = address === undefined ? 'span' : 'a';
  return (
    <Name data-part='name' href={address}>
      <bdi>{children}</bdi>
    </Name>
  );
}

/** Says which mark means what, for a form that draws two things. */
export function Keys(
  { items }: {
    readonly items: readonly {
      readonly label: string;
      readonly kind?: 'line' | 'dash' | 'dots';
      readonly tone?: number | 'quiet' | 'ink';
      readonly dim?: boolean;
      /** The shade of one color, for parts that lie in a row. */
      readonly step?: number;
    }[];
  },
): VNode {
  return (
    <div data-part='legend'>
      {items.map(({ label, kind, tone = 1, dim, step }, i) => (
        <span key={i} data-part='key' data-tone={tone} data-kind={kind}>
          <i
            data-part='swatch'
            data-dim={dim || step !== undefined || undefined}
            data-step={step}
          />
          <bdi>{label}</bdi>
        </span>
      ))}
    </div>
  );
}
