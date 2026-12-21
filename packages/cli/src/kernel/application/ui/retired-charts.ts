/** Copied charts still belong to the app. Never resolve them again on a bulk update. */
export function retiredChart(ref: string): string | undefined {
  switch (ref) {
    case 'chart':
      return 'OverTime from @netscript/charts/over-time';
    case 'chart-block':
      return 'Ranking from @netscript/charts/ranking or OverTime from @netscript/charts/over-time for columns';
    case 'donut':
      return 'Share from @netscript/charts/share';
    default:
      return undefined;
  }
}

/** Tell callers of ui:add which import and migration replace a retired copy. */
export function missingRegistryItem(ref: string, fallback: string): Error {
  const replacement = retiredChart(ref);
  return new Error(
    replacement
      ? `Use ${replacement} instead of copying ${ref}. For existing copies, run netscript ui:migrate charts --dry-run.`
      : fallback,
  );
}
