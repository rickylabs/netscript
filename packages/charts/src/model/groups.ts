import type { GroupsProps } from '../domain/marks.ts';
import { type LooseRow, readAmount } from '../domain/rows.ts';

/** Rows that stand together under one name. */
export interface Group {
  readonly key: string;
  readonly label: string;
  readonly short?: string;
  readonly total?: number;
  /** The indexes of its rows, which are neighbours. */
  readonly rows: readonly number[];
}

/** Put neighbours with the same name into one group. */
export function readGroups(
  rows: readonly LooseRow[],
  { by, label, short, total }: GroupsProps<LooseRow>,
): Group[] {
  const members = rows.map((row) => by(row));
  const parts: number[][] = [];
  members.forEach((name, row) => {
    if (name === members[row - 1]) parts[parts.length - 1].push(row);
    else parts.push([row]);
  });
  return parts.map((indexes) => {
    const name = members[indexes[0]];
    const part = indexes.map((row) => rows[row]);
    return {
      key: `${name} ${indexes[0]}`,
      label: label?.(part) ?? name,
      short: short?.(part),
      total: total === undefined
        ? total
        : part.reduce((sum, row) => sum + (readAmount(row, total) ?? 0), 0),
      rows: indexes,
    };
  });
}
