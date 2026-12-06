import type { ResolvedContribution } from '../mod.ts';

/** Build a resolved contribution for ordering tests. */
export function contribution(
  mountId: string,
  id: string,
  options: { readonly order?: number; readonly apiMajor?: number } = {},
): ResolvedContribution {
  const apiMajor = options.apiMajor ?? 1;
  return {
    identity: { mountId },
    id,
    apiMajor,
    fullyQualifiedId: `${mountId}/${id}/v${apiMajor}`,
    order: options.order,
  };
}

/** Every permutation of `items`, for determinism checks. */
export function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const result: T[][] = [];
  for (const [index, item] of items.entries()) {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) result.push([item, ...tail]);
  }
  return result;
}

/**
 * Return the distinct outputs `order` produces over every permutation of `items`, keyed by the
 * fully-qualified ids it returns. A deterministic ordering yields exactly one key.
 */
export function distinctOrderings(
  items: readonly ResolvedContribution[],
  order: (input: readonly ResolvedContribution[]) => readonly ResolvedContribution[],
): Set<string> {
  const outputs = new Set<string>();
  for (const permutation of permutations(items)) {
    outputs.add(
      order(permutation)
        .map((item) => `${item.fullyQualifiedId}@${item.order ?? 'none'}`)
        .join(','),
    );
  }
  return outputs;
}

/** Compile-time exact type equality. */
export type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
  ? true
  : false;
