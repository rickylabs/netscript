import type { VNode } from 'preact';
import type { ChartContent } from '../../domain/content.ts';
import { type AxisMessages, fill } from '../../domain/messages.ts';
import type { ReadoutPoint } from '../../domain/root.ts';
import type { LooseRow } from '../../domain/rows.ts';
import type { ChartModel } from '../../model/chart-model.ts';
import { highest } from '../../model/reading.ts';
import { rowStyle } from '../../runtime/style.ts';

/** The values of a position, as the package shows them. */
function contentOf(
  { label, rows, since, pinned }: ReadoutPoint<LooseRow>,
  messages: AxisMessages,
): VNode {
  return (
    <>
      <strong>
        <bdi>{label}</bdi>
      </strong>
      <dl>
        {rows.map((row, i) => (
          <div key={i} data-tone={row.tone || undefined} data-total={!row.tone || undefined}>
            <dt data-kind={row.kind || undefined}>
              {row.tone && <i data-part='swatch' />}
              <bdi>{row.label}</bdi>
            </dt>
            <dd>
              <bdi>{row.text}</bdi>
              {since && <small>{row.change}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {pinned && (
        <span data-part='hint' data-since={since && ''}>
          <bdi>
            {since ? fill(messages.changeSince, { date: since.label }) : messages.pinned}
          </bdi>
        </span>
      )}
    </>
  );
}

/** Draws the values in place of the package. */
export type ReadoutContent = (point: ReadoutPoint<LooseRow>) => ChartContent;

/**
 * The box with the values of the position that a reader looks at. The stylesheet places it: beside
 * the position in a wide chart, and above the plot in a narrow one.
 *
 * @param point The values. Without them, the box is closed.
 * @param custom The app draws the values itself.
 */
export function readout(
  model: ChartModel,
  messages: AxisMessages,
  row: number,
  point: ReadoutPoint<LooseRow> | undefined,
  custom?: ReadoutContent,
): VNode {
  // The box starts beside all bars of the row. A line has no width of its own.
  const bars = model.series.map(({ kind, slot }) => kind === 'bar' ? slot?.[1] ?? 1 : 0);
  return (
    <div
      data-part='readout'
      data-open={point && ''}
      data-side={model.at[row] * 2 > model.x[0] + model.x[1] ? 'start' : 'end'}
      aria-hidden='true'
      style={point && rowStyle(model, row, { '--of': highest(bars) })}
    >
      {point && (custom ? custom(point) : contentOf(point, messages))}
    </div>
  );
}
