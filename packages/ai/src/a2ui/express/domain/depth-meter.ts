/**
 * Measures how deep the parts of a program build on each other.
 *
 * @module
 */

import type { ExpressSpan } from './ast.ts';
import { ExpressValidationError } from './errors.ts';

/**
 * How deep the values and components of a program may build on each other.
 *
 * One statement nests at most 64 levels, and a surface holds data of at most 100. The rest is left
 * for variables that name other variables.
 */
const MAX_DEPTH = 256;

/** Counts the levels of steps that lead to further steps, up to a limit. */
export class DepthMeter {
  #depth = 0;
  #deepest = 0;

  /** Runs a step one level further down. */
  nest<T>(span: ExpressSpan, step: () => T): T {
    this.reach(1, span);
    this.#depth++;
    try {
      return step();
    } finally {
      this.#depth--;
    }
  }

  /** Runs a step and returns how many levels it needs. */
  measure(step: () => void): number {
    const outer = this.#deepest;
    this.#deepest = this.#depth;
    step();
    const levels = this.#deepest - this.#depth;
    this.#deepest = Math.max(outer, this.#deepest);
    return levels;
  }

  /**
   * Counts levels below the present one. A step that needs a result from before counts the levels
   * of that result, so the limit does not depend on the order of the lines.
   */
  reach(levels: number, span: ExpressSpan): void {
    const depth = this.#depth + levels;
    if (depth > MAX_DEPTH) {
      throw new ExpressValidationError(
        `The variables of the block build on each other more than ${MAX_DEPTH} levels deep.`,
        { code: 'A2UI_EXPRESS_DEPTH_EXCEEDED', ...span },
      );
    }
    this.#deepest = Math.max(this.#deepest, depth);
  }
}
