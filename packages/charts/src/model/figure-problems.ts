/** Count the values that a chart shows as gaps although the data has something there. */
function unreadable(raw: readonly unknown[], values: readonly (number | null)[]): number {
  return raw.filter((value, i) => value != null && values[i] === null).length;
}

/** What a developer reads about values that are not numbers. */
export function unreadableText(
  what: string,
  raw: readonly unknown[],
  values: readonly (number | null)[],
): string | undefined {
  const count = unreadable(raw, values);
  return count
    ? `Values that are not numbers in ${what}: ${count}. They show as gaps. ` +
      'Use null for a missing value.'
    : undefined;
}

/** What a developer reads about values below zero in a chart that draws amounts as areas. */
export function negativeText(
  what: string,
  values: readonly (number | null)[],
): string | undefined {
  const count = values.filter((value) => value !== null && value < 0).length;
  return count
    ? `Values below zero in ${what}: ${count}. This form only shows amounts, so these rows have a ` +
      'text and no mark. Use OverTime or Ranking with bars for values below zero.'
    : undefined;
}
