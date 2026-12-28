import { inspectSchema } from './adapters/drizzle-schema.ts';
import { compose, validateSpace } from './application/define-space.ts';
import type { DbSpaceDescriptor, SpaceOptions } from './domain/space.ts';

/** Check physical ownership and snapshot a space without opening a connection. */
export function defineDbSpace<S extends object>(
  id: string,
  options: SpaceOptions<S>,
): DbSpaceDescriptor<S> {
  return validateSpace(id, options, inspectSchema);
}

/** Validate one target and return frozen snapshots with dependencies before their consumers. */
export function orderSpaces<T extends DbSpaceDescriptor>(
  spaces: readonly T[],
): readonly DbSpaceDescriptor<T['schema']>[] {
  return compose<T['schema']>(spaces, inspectSchema);
}
