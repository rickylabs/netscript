import type { GroupsProps } from '../domain/marks.ts';
import { type LooseRow, readAmount } from '../domain/rows.ts';
import type { ChartModel } from './chart-model.ts';
import { sumOf } from './point.ts';

/** Rows that stand together under one name. */
export interface Group {
  readonly key: string;
  readonly label: string;
  readonly short?: string;
  /** Nothing without a column to add up, and null when none of its rows has a value. */
  readonly total?: number | null;
  /** The indexes of its rows in view, which are neighbours. */
  readonly rows: readonly number[];
}

/** Put neighbours with the same name into one group. Only the rows in view count. */
export function readGroups(
  { rows, shown: [first, last] }: Pick<ChartModel, 'rows' | 'shown'>,
  { by, label, short, total }: GroupsProps<LooseRow>,
): Group[] {
  const names = rows.map((row) => by(row));
  const groups: number[][] = [];
  for (let row = first; row <= last; row++) {
    if (row > first && names[row] === names[row - 1]) groups[groups.length - 1].push(row);
    else groups.push([row]);
  }
  return groups.map((group) => {
    const name = names[group[0]];
    const part = group.map((row) => rows[row]);
    return {
      key: `${name} ${group[0]}`,
      label: label?.(part) ?? name,
      short: short?.(part),
      total: total === undefined ? total : sumOf(part.map((row) => readAmount(row, total))),
      rows: group,
    };
  });
}
