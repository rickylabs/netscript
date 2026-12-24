/**
 * Limits how much data the variables of an Express block copy.
 *
 * Every use of a variable copies its value. A few lines that each use the variable above them twice
 * would otherwise fill the memory of the process.
 *
 * @module
 */

import type { ExpressSpan } from './ast.ts';
import { ExpressValidationError } from './errors.ts';

/** What a block of any length may copy. */
const BASE_SIZE = 10_000;
/** What a block may copy for each character of its source. */
const SIZE_PER_CHARACTER = 10;

/** Counts the values in some data, with the characters of its texts and keys. */
export function sizeOfData(value: unknown): number {
  if (typeof value === 'string') return value.length + 1;
  if (value === null || typeof value !== 'object') return 1;
  let size = 1;
  for (const item of Object.values(value)) size += sizeOfData(item);
  if (!Array.isArray(value)) { for (const key of Object.keys(value)) size += key.length; }
  return size;
}

/** What the variables of one block may still copy. All surfaces of the block share it. */
export class CopyBudget {
  #left: number;

  /** Creates the budget of a block with a source of the given length. */
  constructor(sourceLength: number) {
    this.#left = BASE_SIZE + SIZE_PER_CHARACTER * sourceLength;
  }

  /** Pays for one copy, or rejects the block. */
  spend(size: number, span: ExpressSpan): void {
    this.#left -= size;
    if (this.#left >= 0) return;
    throw new ExpressValidationError('The variables of the block repeat too much data.', {
      code: 'A2UI_EXPRESS_EXPANSION_EXCEEDED',
      ...span,
    });
  }
}
