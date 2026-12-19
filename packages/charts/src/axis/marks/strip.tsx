import type { VNode } from 'preact';
import type { ChartContent } from '../../domain/content.ts';
import type { StripProps } from '../../domain/marks.ts';
import { type LooseRow, readColumn, readNumber } from '../../domain/rows.ts';
import { highest } from '../../model/reading.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import { type AxisContext, defineMark, outsideOfChart } from '../create-mark.ts';
import '../../styles/marks.sheet.ts';

function StripBars(
  { chart: { model, row: read }, y, label, focus }: StripProps<LooseRow> & {
    readonly chart: AxisContext;
  },
): VNode {
  const [first, last] = model.shown;
  const values = model.rows.map((row) => readNumber(readColumn(row, y)) ?? 0);
  const top = highest(values, 1e-9);
  return (
    <div data-part='strip' data-tone='1' aria-hidden='true'>
      <span>{label}</span>
      {values.slice(first, last + 1).map((value, i) => {
        const row = first + i;
        return (
          <i
            key={model.keys[row]}
            data-part='bar'
            data-row={row}
            data-fill='up'
            data-dim={focus && !focus(model.rows[row]) || undefined}
            data-on={row === read || undefined}
            style={{ ...rowStyle(model, row), ...variables({ '--h': value / top }) }}
          />
        );
      })}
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
 * @param _props The column, its name and the bars that stay strong.
 */
export function Strip<Row>(_props: StripProps<Row>): ChartContent {
  return outsideOfChart('Strip');
}
defineMark<StripProps<LooseRow>>(Strip, 'strip', StripBars, 'below');
