import type { AppTarget } from '../../protocol/mod.ts';
import type { ScaffoldArtifact } from './artifact.ts';

/** Optional host scaffold context passed to an item scaffolder during emission. */
export interface ItemScaffoldContext {
  /** Target frontend application when emitting app-targeted starter resources. */
  readonly target?: AppTarget;
}

/**
 * Unified generator contract for plugin-owned userland items.
 *
 * @typeParam TInput Input shape validated by the plugin before emission.
 *
 * @example
 * ```ts
 * import { textArtifact, type ItemScaffolder } from '@netscript/plugin/adapter';
 *
 * const jobScaffolder: ItemScaffolder<{ readonly name: string }> = {
 *   name: 'job',
 *   emit(input) {
 *     return [textArtifact(`src/jobs/${input.name}.ts`, 'export {};')];
 *   },
 * };
 * ```
 */
export interface ItemScaffolder<TInput> {
  /** Resource name emitted by this scaffolder. */
  readonly name: string;
  /**
   * Emit deterministic artifacts for a validated input.
   *
   * @param input Validated item input.
   * @param context Optional host scaffold context, including {@link AppTarget}.
   * @returns Artifacts to write or plan.
   */
  emit(input: TInput, context?: ItemScaffoldContext): readonly ScaffoldArtifact[];
}
