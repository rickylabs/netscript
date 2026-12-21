export interface Page {
  ids: string[];
  links: string[];
  switches: string[];
  redirect?: string;
  article?: string[][];
}
export type Pages = Record<string, Page>;

export function articleDiff(
  path: string,
  before: string[][],
  after: string[][],
): string | undefined {
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const expected = before[i], actual = after[i];
    if (JSON.stringify(expected) === JSON.stringify(actual)) continue;
    const kind = expected?.[0] ?? 'end';
    return path + ' at position ' + (i + 1) + ': expected ' + kind + ' ' +
      JSON.stringify(expected)?.slice(0, 170) + '; received ' +
      (JSON.stringify(actual)?.slice(0, 170) ?? 'end');
  }
  return undefined;
}
