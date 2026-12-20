import type { VNode } from 'preact';
import type { ChartContent } from '../../domain/content.ts';
import type { GroupsProps } from '../../domain/marks.ts';
import { fill } from '../../domain/messages.ts';
import type { LooseRow } from '../../domain/rows.ts';
import { readGroups } from '../../model/groups.ts';
import { variables } from '../../runtime/style.ts';
import { type AxisContext, markOf, type TableContext } from '../create-mark.ts';
import '../../styles/marks.sheet.ts';

/** The last index of some rows. */
const lastOf = (rows: readonly number[]): number => rows[rows.length - 1];

function GroupNames(
  { chart: { model }, ...props }: GroupsProps<LooseRow> & { readonly chart: AxisContext },
): VNode {
  return (
    <div data-part='groups' data-sums={props.total && ''} aria-hidden='true'>
      {readGroups(model.rows, props).map(({ key, label, short, total, rows }) => (
        <span
          key={key}
          data-row={rows.join(' ')}
          style={variables({ '--u0': model.from[rows[0]], '--u1': model.to[lastOf(rows)] })}
        >
          {total !== undefined && <b>{model.short(total)}</b>}
          <em>{label}</em>
          {short && <small>{short}</small>}
        </span>
      ))}
    </div>
  );
}

/** A row of the table with the sum of each group, in the column that it adds up. */
function groupSums(
  props: GroupsProps<LooseRow>,
  { model, columns, messages }: TableContext,
): ReadonlyMap<number, VNode> {
  const own = columns.findIndex(({ y }) => y === props.total);
  return new Map(
    readGroups(model.rows, props).filter(({ total }) => total !== undefined).map((
      { key, label, total, rows },
    ) => [
      lastOf(rows),
      <tr key={key} data-part='sum'>
        <th scope='row'>{fill(messages.totalOf, { name: label })}</th>
        {own < 0
          ? <td colSpan={columns.length}>{model.full(total)}</td>
          : columns.map(({ key }, i) => <td key={key}>{i === own && model.full(total)}</td>)}
      </tr>,
    ]),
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
 * @param props The group of a row, and what stands under it.
 */
export const Groups: <Row>(props: GroupsProps<Row>) => ChartContent = /* @__PURE__ */ markOf(
  'Groups',
  GroupNames,
  'below',
  'groups',
  groupSums,
);
