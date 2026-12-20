/**
 * `Scatter` shows two measures of many things, with one point for each of them.
 *
 * @example
 * ```tsx
 * import { Scatter } from '@netscript/charts/scatter';
 *
 * interface Benchmark {
 *   name: string;
 *   milliseconds: number;
 *   megabytes: number;
 * }
 *
 * export const Benchmarks = (props: { benchmarks: Benchmark[] }) => (
 *   <Scatter
 *     title='Time and memory'
 *     data={props.benchmarks}
 *     name='name'
 *     x='milliseconds'
 *     y='megabytes'
 *     xLabel='Time in ms'
 *     yLabel='Memory in MB'
 *   />
 * );
 * ```
 *
 * @module
 */
import type { TargetedPointerEvent, VNode } from 'preact';
import { useState } from 'preact/hooks';
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { fill, SCATTER_ENGLISH, type ScatterMessages } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName as NameOfRow } from '../domain/rows.ts';
import { ChartFigure, RowName } from '../figure/chart-figure.tsx';
import { DASH } from '../model/axes/number-texts.ts';
import { closestPoint, crossLabels, crossScale } from '../model/cross.ts';
import { unreadableText } from '../model/figure-problems.ts';
import { readFigureRows, readValues } from '../model/figure-rows.ts';
import { linePath } from '../model/path.ts';
import { inBrowser, useAwake } from '../runtime/environment.ts';
import { safeHref } from '../runtime/href.ts';
import { useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/scatter.sheet.ts';

/**
 * The properties of {@link Scatter}.
 *
 * @example
 * ```ts
 * import type { ScatterProps } from '@netscript/charts/scatter';
 *
 * interface Benchmark {
 *   name: string;
 *   milliseconds: number;
 *   megabytes: number;
 *   ours: boolean;
 * }
 * const chart: ScatterProps<Benchmark> = {
 *   title: 'Time and memory',
 *   data: [{ name: 'List', milliseconds: 12, megabytes: 30, ours: true }],
 *   name: 'name',
 *   x: 'milliseconds',
 *   y: 'megabytes',
 *   xLabel: 'Time in ms',
 *   yLabel: 'Memory in MB',
 *   scale: 'log',
 *   focus: (row) => row.ours ? 1 : undefined,
 *   sign: (row) => row.ours ? 'circle' : 'square',
 * };
 * ```
 */
export interface ScatterProps<Row> extends ChartProps {
  /** The things to compare. The chart draws all of them and is made for up to 2,000. */
  readonly data: readonly Row[];
  /** The name of a row: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /** The measure from the start to the end: a column with numbers, or a function. */
  readonly x: RowAmount<Row>;
  /** The measure from the bottom to the top: a column with numbers, or a function. */
  readonly y: RowAmount<Row>;
  /** The name of `x` with its unit. */
  readonly xLabel: string;
  /** The name of `y` with its unit. */
  readonly yLabel: string;
  /** `log` gives each power of ten the same room on both axes. It needs values above zero. */
  readonly scale?: 'linear' | 'log';
  /** The shape of a point. It tells two groups apart without their color. */
  readonly sign?: (row: Row) => 'circle' | 'square' | 'diamond';
  /** The color of the points that a reader should find first. Points without one become quiet. */
  readonly focus?: (row: Row) => Tone | undefined;
  /** Lines that join the places where `y` is `x` times a value. */
  readonly ratios?: readonly { readonly value: number; readonly label: string }[];
  /** Where the name of a row leads. */
  readonly href?: (row: Row) => string | undefined;
}

/** The browser needs too long to style more elements. */
const MOST_POINTS = 2000;
/** A longer table would make the page heavy. */
const MOST_ROWS = 500;
/** How far a pointer may be from a point, in pixels. */
const REACH = 48;
/** The sizes of the plot in a narrow, a medium and a wide chart, in pixels. */
const HEIGHT = [180, 480] as const;
const EXTENTS = [[180, 440], [400, 720], [660, 1800]] as const;

const at = (u: number, v: number) => variables({ '--x': u, '--y': v });

/** Clip a ratio segment `(0, y0) -> (1, y1)` to `y in [0, 1]` so SVG coordinates stay finite. */
function clipLine(
  y0: number,
  y1: number,
): readonly [readonly [number, number], readonly [number, number]] | undefined {
  if (!Number.isFinite(y0) || !Number.isFinite(y1)) return undefined;
  const half = y1 / 2 - y0 / 2;
  if (half === 0) return y0 >= 0 && y0 <= 1 ? [[0, 1], [y0, y1]] : undefined;
  const t0 = (-y0 / 2) / half;
  const t1 = (0.5 - y0 / 2) / half;
  const lo = Math.max(0, Math.min(t0, t1));
  const hi = Math.min(1, Math.max(t0, t1));
  if (lo > hi) return undefined;
  const yAt = (t: number) =>
    t === t0 ? 0 : t === t1 ? 1 : t === 0 ? y0 : t === 1 ? y1 : y0 + 2 * t * half;
  const ends = [yAt(lo), yAt(hi)] as const;
  return ends.every(Number.isFinite) ? [[lo, hi], ends] : undefined;
}

/** A row that has a place in the plot. */
interface Placed {
  readonly row: number;
  readonly u: number;
  readonly v: number;
  readonly name: string;
  readonly focus: boolean;
}

/** What a reader learns about a point: its name, optional link and its two values. */
interface Reading {
  readonly point: Placed;
  readonly name: string;
  readonly href?: string;
  readonly rows: readonly (readonly [label: string, value: string])[];
}

/** The slider for the keys and the values of the point that a reader looks at. */
function Reader({ points, read, title, messages, children }: {
  readonly points: readonly Placed[];
  readonly read: (point: Placed) => Reading;
  readonly title: string;
  readonly messages: ScatterMessages;
  readonly children: VNode;
}): VNode {
  const awake = useAwake();
  const [at, setAt] = useState(-1);
  // New data can have fewer points.
  const point: Placed | undefined = points[at];
  const under = (event: TargetedPointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const part = (event.clientX - box.left) / box.width;
    const fromRight = getComputedStyle(event.currentTarget).direction === 'rtl';
    const place = { u: fromRight ? 1 - part : part, v: (box.bottom - event.clientY) / box.height };
    setAt(closestPoint(points, place, box, REACH));
  };
  const reading = point && read(point);
  const textOf = ({ name, rows }: Reading) =>
    [name, ...rows.map((row) => row.join(': '))].join(', ');
  return (
    <div
      data-part='field'
      onPointerMove={inBrowser((event) => {
        if (event.pointerType === 'mouse' || event.buttons) under(event);
      })}
      onPointerDown={inBrowser(under)}
      onPointerLeave={inBrowser((event) => event.pointerType === 'mouse' && setAt(-1))}
      onFocusOut={inBrowser((event) =>
        !event.currentTarget.contains(event.relatedTarget as Node | null) && setAt(-1)
      )}
      onKeyDown={inBrowser((event) => {
        if (event.key !== 'Escape') return;
        (event.currentTarget.querySelector('[data-part=keys]') as HTMLElement | null)?.focus();
        setAt(-1);
      })}
    >
      {children}
      {awake && points.length > 0 && (
        <input
          data-part='keys'
          type='range'
          min={0}
          max={points.length - 1}
          value={point ? at : 0}
          aria-label={fill(messages.values, { title })}
          aria-valuetext={textOf(reading ?? read(points[0]))}
          onFocus={({ currentTarget }) =>
            currentTarget.matches(':focus-visible') && !point && setAt(0)}
          onInput={({ currentTarget }) => setAt(Number(currentTarget.value))}
        />
      )}
      {reading && (
        <div style={variables({ '--x': point.u, '--y': point.v })}>
          <i data-part='cursor' aria-hidden='true' />
          <div
            data-part='readout'
            data-side={point.u > 0.5 ? 'start' : 'end'}
            aria-hidden={reading.href ? undefined : 'true'}
          >
            <strong>
              {reading.href
                ? (
                  <a data-part='name' href={reading.href}>
                    <bdi>{reading.name}</bdi>
                  </a>
                )
                : <bdi>{reading.name}</bdi>}
            </strong>
            <dl aria-hidden={reading.href ? 'true' : undefined}>
              {reading.rows.map(([label, value]) => (
                <div key={label}>
                  <dt>
                    <bdi>{label}</bdi>
                  </dt>
                  <dd>
                    <bdi>{value}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Show two measures of many things. The names stand beside the points as long as they have room. A
 * pointer, a finger and the arrow keys read the other ones, and a table has all values.
 *
 * @example
 * ```tsx
 * import { Scatter } from '@netscript/charts/scatter';
 *
 * interface Benchmark {
 *   name: string;
 *   cost: number;
 *   score: number;
 *   ours: boolean;
 * }
 *
 * export const Costs = (props: { benchmarks: Benchmark[] }) => (
 *   <Scatter
 *     title='Score and cost'
 *     data={props.benchmarks}
 *     name='name'
 *     x='cost'
 *     y='score'
 *     xLabel='Cost per month'
 *     yLabel='Score'
 *     scale='log'
 *     focus={(row) => row.ours ? 1 : undefined}
 *     ratios={[{ value: 10, label: '10 points for each franc' }]}
 *     href={(row) => `/benchmarks/${row.name}`}
 *   />
 * );
 * ```
 *
 * @param props The rows, the two measures and their names.
 * @returns A figure with the chart and a table of its values.
 */
export function Scatter<Row>(props: ScatterProps<Row>): ChartContent {
  const { title, data, xLabel, yLabel, focus, href, ratios = [] } = props;
  const log = props.scale === 'log';
  const texts = useTexts(props);
  const messages = useMessages(SCATTER_ENGLISH, props.messages);
  const { names, keys, raw: rawX, values: xs } = readFigureRows(data, props.name, props.x);
  const { raw: rawY, values: ys } = readValues(data, props.y);
  // A logarithm only has a place for values above zero.
  const has = (value: number | null): value is number => value !== null && (!log || value > 0);
  const rows = data.map((_, i) => i).filter((i) => has(xs[i]) && has(ys[i]));
  const x = crossScale(rows.map((i) => Number(xs[i])), log);
  const y = crossScale(rows.map((i) => Number(ys[i])), log);
  const points = rows.map((row): Placed => ({
    row,
    u: x.at(Number(xs[row])),
    v: y.at(Number(ys[row])),
    name: names[row],
    focus: focus?.(data[row]) !== undefined,
  })).sort((a, b) => a.u - b.u || a.v - b.v);
  const validRatios = ratios.filter(({ value }) => Number.isFinite(value) && (!log || value > 0));
  useProblems(
    title,
    () => [
      unreadableText('x', rawX, xs),
      unreadableText('y', rawY, ys),
      rows.length < data.length &&
      `Rows without a place in the plot: ${data.length - rows.length}. They only stand in the ` +
        `table. A point needs two values${log ? ' above zero' : ''}.`,
      validRatios.length < ratios.length &&
      `Ratios that cannot be drawn: ${ratios.length - validRatios.length}. ` +
        `A ratio needs a finite number${log ? ' above zero' : ''}.`,
      data.length > MOST_POINTS &&
      `The chart draws ${data.length} points. Rendering more than 2,000 points can slow down ` +
        'the page. Show a part of the data, or group it on the server.',
    ],
    [data, ratios, log],
  );
  const read = (point: Placed): Reading => ({
    point,
    name: point.name,
    href: safeHref(href?.(data[point.row])),
    rows: [[xLabel, texts.full(rawX[point.row])], [yLabel, texts.full(rawY[point.row])]],
  });
  /** The reader keeps this element, so a movement of the pointer does not touch the points. */
  const drawing = (blank: boolean): VNode => {
    const dot = points.length > 500 ? 4 : points.length > 100 ? 6 : 11;
    const lines = validRatios.map(({ value, label }) => ({
      label,
      at: (part: number) => y.at(x.valueAt(part) * value),
    }));
    const places = EXTENTS.map((width) =>
      crossLabels(points, dot / 2, lines, { width, height: HEIGHT })
    );
    const toneOf = (row: number) => focus ? focus(data[row]) ?? 'quiet' : 1;
    return (
      <div
        data-part='points'
        aria-hidden='true'
        data-many={points.length > 100 || undefined}
        style={variables({ '--dot': dot })}
      >
        {x.ticks.map((tick) => <i key={tick} data-part='rule-x' style={at(x.at(tick), 0)} />)}
        {y.ticks.map((tick) => <i key={tick} data-part='rule-y' style={at(0, y.at(tick))} />)}
        <svg viewBox='0 -1000 1000 1000' preserveAspectRatio='none'>
          {lines.map((line, i) => {
            const clipped = clipLine(line.at(0), line.at(1));
            return clipped && (
              <path
                key={i}
                d={linePath(clipped[0], clipped[1], { curve: 'straight' })}
                vector-effect='non-scaling-stroke'
              />
            );
          })}
        </svg>
        {points.map(({ row, u, v, focus }) => (
          <i
            key={keys[row]}
            data-part='point'
            data-sign={props.sign?.(data[row])}
            data-tone={toneOf(row)}
            data-focus={focus || undefined}
            style={at(u, v)}
          />
        ))}
        {lines.map(({ label, at: height }, i) =>
          places.map(({ lines }, size) => {
            const part = lines[i];
            return part !== undefined && (
              <small key={`${size} ${i}`} data-size={size} style={at(part, height(part))}>
                <bdi>{label}</bdi>
              </small>
            );
          })
        )}
        {points.map(({ row, u, v, name, focus }, i) => {
          const sides = places.map(({ names }) => names[i]);
          const address = blank ? undefined : safeHref(href?.(data[row]));
          const Name = address === undefined ? 'span' : 'a';
          // The links of the table are the ones for the keyboard and a screen reader.
          return sides.some(Boolean) && (
            <Name
              key={keys[row]}
              data-part='name'
              data-focus={focus || undefined}
              data-narrow={sides[0]}
              data-medium={sides[1]}
              data-wide={sides[2]}
              href={address}
              tabIndex={address === undefined ? undefined : -1}
              style={at(u, v)}
            >
              <bdi>{name}</bdi>
            </Name>
          );
        })}
      </div>
    );
  };
  const cell = (value: unknown): VNode => {
    const text = texts.full(value);
    if (text !== DASH) return <bdi>{text}</bdi>;
    return (
      <>
        <span aria-hidden='true'>{DASH}</span>
        <span class='ns-plot-words'>{messages.missing}</span>
      </>
    );
  };
  /** The values of every point, with the links that the keyboard reaches. */
  const rowsTable = (from: number, to: number): VNode => (
    <table>
      <thead>
        <tr>
          {[messages.name, xLabel, yLabel].map((head, i) => (
            <th key={i} scope='col'>
              <bdi>{head}</bdi>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.slice(from, to).map((row, offset) => {
          const i = from + offset;
          return (
            <tr key={keys[i]}>
              <th scope='row'>
                <RowName href={href?.(row)}>{names[i]}</RowName>
              </th>
              <td>{cell(rawX[i])}</td>
              <td>{cell(rawY[i])}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
  const table = (id: string): VNode => (
    <details data-part='data'>
      <summary>
        <bdi>{messages.table}</bdi>
      </summary>
      <div data-part='scroll' tabIndex={0} role='region' aria-labelledby={`${id}t`}>
        {rowsTable(0, MOST_ROWS)}
        {data.length > MOST_ROWS && (
          <>
            <p>
              <bdi>
                {fill(messages.pointLimit, {
                  shown: texts.count(MOST_ROWS),
                  total: texts.count(data.length),
                })}
              </bdi>
            </p>
            {Array.from(
              { length: Math.ceil((data.length - MOST_ROWS) / MOST_ROWS) },
              (_, chunk) => {
                const from = (chunk + 1) * MOST_ROWS;
                const to = Math.min(data.length, from + MOST_ROWS);
                return (
                  <details key={from} data-part='more'>
                    <summary>
                      <bdi>{`${texts.count(from + 1)}–${texts.count(to)}`}</bdi>
                    </summary>
                    {rowsTable(from, to)}
                  </details>
                );
              },
            )}
          </>
        )}
      </div>
    </details>
  );
  return (
    <ChartFigure
      {...props}
      chart='scatter'
      empty={!rows.length}
      content={[names, rawX, rawY]}
      after={table}
    >
      {(blank) => (
        <>
          <bdi data-part='y-name' aria-hidden='true'>{yLabel}</bdi>
          <div data-part='axis-y' aria-hidden='true'>
            {texts.labels(y.ticks).map((text, i) => (
              <span key={i} style={variables({ '--y': y.at(y.ticks[i]) })}>{text}</span>
            ))}
          </div>
          <Reader points={blank ? [] : points} read={read} title={title} messages={messages}>
            {drawing(blank)}
          </Reader>
          <div data-part='axis-x' aria-hidden='true'>
            {texts.labels(x.ticks).map((text, i) => (
              <span
                key={i}
                data-minor={x.ticks.length > 3 && i % 2 ? '' : undefined}
                style={variables({ '--x': x.at(x.ticks[i]) })}
              >
                {text}
              </span>
            ))}
          </div>
          <bdi data-part='x-name' aria-hidden='true'>{xLabel}</bdi>
        </>
      )}
    </ChartFigure>
  );
}
