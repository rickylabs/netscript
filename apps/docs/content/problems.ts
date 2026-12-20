/** An error in the source of a page, with the place where the author corrects it. */
export interface Problem {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

/** Collects the errors of one pass, so an author sees all of them after one run. */
export class Problems {
  readonly #found: Problem[] = [];

  add(file: string, line: number, message: string): void {
    this.#found.push({ file, line, message });
  }

  /** All problems recorded so far in order. */
  all(): readonly Problem[] {
    return this.#found;
  }

  /** Stop the build when the pass that just ended found an error. */
  stopIfAny(): void {
    if (this.#found.length === 0) return;
    const lines = this.#found.map(({ file, line, message }) => `${file}:${line} ${message}`);
    const count = lines.length === 1 ? '1 error' : `${lines.length} errors`;
    throw new Error(
      `The documentation has ${count}. Correct each line below and build again.\n${
        lines.join('\n')
      }`,
    );
  }
}
