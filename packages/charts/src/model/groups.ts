import type { GroupsProps } from '../domain/marks.ts';
import { type LooseRow, readAmount } from '../domain/rows.ts';

/** Rows that stand together under one name. */
export interface Group {
  readonly key: string;
  readonly label: string;
  readonly short?: string;
  readonly total?: number;
  /** The column of the total. */
  readonly y?: string;
  /** The first and the last row. */
  readonly first: number;
  readonly last: number;
}

/** Put neighbours with the same name into one group. */
export function readGroups(
  rows: readonly LooseRow[],
  members: readonly string[],
  { label, short, total }: GroupsProps<LooseRow>,
): Group[] {
  const groups: Group[] = [];
  for (let first = 0; first < members.length;) {
    let last = first;
    while (members[last + 1] === members[first]) last++;
    const part = rows.slice(first, last + 1);
    groups.push({
      key: `${members[first]} ${first}`,
      label: label?.(part) ?? members[first],
      short: short?.(part),
      total: total === undefined
        ? undefined
        : part.reduce((sum, row) => sum + (readAmount(row, total) ?? 0), 0),
      y: total,
      first,
      last,
    });
    first = last + 1;
  }
  return groups;
}
