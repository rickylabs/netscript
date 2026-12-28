/**
 * Limits how large the messages of a block become.
 *
 * A notation is shorter than the messages that it stands for. A variable, an ID or the value of a
 * field can appear in thousands of places that take a few characters each, so a short block could
 * otherwise fill the memory of the process.
 *
 * @module
 */

/** What a block of any length may use. */
const BASE_SIZE = 10_000;
/** What a block may copy for each character of its source. */
const COPIES_PER_CHARACTER = 10;
/** How large the messages of a block may be for each character of its source. */
const OUTPUT_PER_CHARACTER = 100;

/**
 * Counts the values in some data, with the characters of its texts and keys. The count ends soon
 * after it passes `limit`.
 */
export function sizeOfData(value: unknown, limit: number = Infinity): number {
  if (typeof value === 'string') return value.length + 1;
  if (value === null || typeof value !== 'object') return 1;
  let size = 1;
  for (const [key, item] of Object.entries(value)) {
    if (size > limit) return size;
    size += sizeOfData(item, limit - size);
    if (!Array.isArray(value)) size += key.length;
  }
  return size;
}

/** Creates the error of a format for a place in its source. */
export type SizeErrorFactory<Place> = (message: string, place?: Place) => Error;

/** What one block may still use. All surfaces of the block share it. */
export class SizeBudget<Place> {
  readonly #outputLimit: number;
  readonly #createError: SizeErrorFactory<Place>;
  #copies: number;
  #output: number;

  /** Creates the budget of a block with a source of the given length. */
  constructor(sourceLength: number, createError: SizeErrorFactory<Place>) {
    this.#createError = createError;
    this.#copies = BASE_SIZE + COPIES_PER_CHARACTER * sourceLength;
    this.#outputLimit = BASE_SIZE + OUTPUT_PER_CHARACTER * sourceLength;
    this.#output = this.#outputLimit;
  }

  /** Pays for another use of a value that the source writes once. */
  copy(size: number, place?: Place): void {
    this.#copies -= size;
    if (this.#copies < 0) throw this.#createError('The block repeats too much data.', place);
  }

  /** Pays for a text that the compiler makes up, such as the ID of a component without a name. */
  write(size: number, place?: Place): void {
    this.#output -= size;
    if (this.#output < 0) throw this.#tooLarge(place);
  }

  /** Rejects finished messages that are too large. It runs before any other check reads them. */
  assertFits(messages: readonly unknown[]): void {
    if (sizeOfData(messages, this.#outputLimit) > this.#outputLimit) throw this.#tooLarge();
  }

  #tooLarge(place?: Place): Error {
    return this.#createError('The messages of the block are too large for its source.', place);
  }
}
