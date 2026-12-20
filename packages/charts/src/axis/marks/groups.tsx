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
          {total !== undefined && (
            <b>
              <bdi>{model.short(total)}</bdi>
            </b>
          )}
          <em>
            <bdi>{label}</bdi>
          </em>
          {short && (
            <small>
              <bdi>{short}</bdi>
            </small>
          )}
        </span>
      ))}
    </div>
  );
}

/**
 * A row of the table for each group, because the drawing leaves out what does not fit: the sum
 * after its rows, in the column that it adds up, or the name alone before them.
 */
function groupRows(
  props: GroupsProps<LooseRow>,
  { model, columns, messages }: TableContext,
): ReadonlyMap<number, VNode> {
  const own = columns.findIndex(({ y }) => y === props.total);
  const [first] = model.shown;
  return new Map(
    readGroups(model.rows, props).filter(({ rows }) => lastOf(rows) >= first).map((
      { key, label, total, rows },
    ) => {
      const sum = total !== undefined && <bdi>{model.full(total)}</bdi>;
      return [
        sum ? lastOf(rows) : Math.max(rows[0], first) - 1,
        <tr key={key} data-part='sum'>
          <th scope='row'>
            <bdi>{sum ? fill(messages.totalOf, { name: label }) : label}</bdi>
          </th>
          {own < 0
            ? <td colSpan={columns.length}>{sum}</td>
            : columns.map(({ key }, i) => <td key={key}>{i === own && sum}</td>)}
        </tr>,
      ];
    }),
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
  groupRows,
);
