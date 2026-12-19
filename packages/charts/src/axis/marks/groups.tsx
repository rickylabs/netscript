import type { VNode } from 'preact';
import type { ChartContent } from '../../domain/content.ts';
import type { GroupsProps } from '../../domain/marks.ts';
import type { LooseRow } from '../../domain/rows.ts';
import { variables } from '../../runtime/style.ts';
import { type AxisContext, defineMark, outsideOfChart } from '../create-mark.ts';
import '../../styles/marks.sheet.ts';

function GroupNames({ chart: { model, row } }: { readonly chart: AxisContext }): VNode {
  const read = row < 0 ? model.peak : row;
  return (
    <div data-part='groups' aria-hidden='true'>
      {model.groups.map(({ key, label, short, total, first, last, from, to }) => (
        <span
          key={key}
          data-on={read >= first && read <= last || undefined}
          style={variables({ '--u0': from, '--u1': to })}
        >
          {total !== undefined && <b>{model.short(total)}</b>}
          <em>{label}</em>
          {short && <small>{short}</small>}
        </span>
      ))}
    </div>
  );
}

/**
 * Name groups of rows under the axis, such as the weeks of a month, with the sum of each.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 * import { Groups } from '@netscript/charts/marks';
 *
 * interface Day {
 *   day: Date;
 *   week: number;
 *   invitations: number;
 * }
 * const Sent = createChart<Day>();
 *
 * export const Chart = (props: { days: Day[] }) => (
 *   <Sent.Root data={props.days} x='day' title='Invitations'>
 *     <Sent.Bar y='invitations' label='Sent' />
 *     <Groups<Day> by={(row) => `Week ${row.week}`} total='invitations' />
 *   </Sent.Root>
 * );
 * ```
 *
 * @param _props The group of a row, and what stands under it.
 */
export function Groups<Row>(_props: GroupsProps<Row>): ChartContent {
  return outsideOfChart('Groups');
}
defineMark<GroupsProps<LooseRow>>(Groups, 'groups', GroupNames, 'below');
