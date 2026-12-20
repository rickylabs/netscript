import type { VNode } from 'preact';
import type { ChartContent } from '../../domain/content.ts';
import type { StripProps } from '../../domain/marks.ts';
import { type LooseRow, readAmount } from '../../domain/rows.ts';
import { highest } from '../../model/reading.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import { type AxisContext, markOf } from '../create-mark.ts';
import '../../styles/marks.sheet.ts';

function StripBars(
  { chart: { model }, y, label, focus }: StripProps<LooseRow> & { readonly chart: AxisContext },
): VNode {
  const [first, last] = model.shown;
  const values = model.rows.map((row) => readAmount(row, y) ?? 0);
  // Negative values hang below a line at zero.
  const low = -highest(values.map((value) => -value));
  const size = highest(values) - low || 1;
  return (
    <div data-part='strip' data-tone='1' aria-hidden='true'>
      <span>{label}</span>
      <div data-part='strip-bars' style={variables({ '--l': -low / size })}>
        {values.slice(first, last + 1).map((value, i) => {
          const row = first + i;
          return (
            <i
              key={model.keys[row]}
              data-part='bar'
              data-row={row}
              data-fill={value < 0 ? 'down' : 'up'}
              data-dim={focus && !focus(model.rows[row]) || undefined}
              style={rowStyle(model, row, { '--h': (value - low) / size })}
            />
          );
        })}
      </div>
    </div>
  );
}

/**
 * Draw a second measure under the axis, as a row of small bars with a scale of their own.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 * import { Strip } from '@netscript/charts/marks';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 *   returned: number;
 * }
 * const Sent = createChart<Day>();
 *
 * export const Chart = (props: { days: Day[] }) => (
 *   <Sent.Root data={props.days} x='day' title='Invitations'>
 *     <Sent.Area y='invitations' label='Sent' />
 *     <Strip<Day> y='returned' label='Returned' focus={(row) => row.returned > 10} />
 *   </Sent.Root>
 * );
 * ```
 *
 * @param props The column, its name and the bars that stay strong.
 */
export const Strip: <Row>(props: StripProps<Row>) => ChartContent = /* @__PURE__ */ markOf(
  'Strip',
  StripBars,
  'below',
);
