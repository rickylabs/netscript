import { applyEdits, getNodeValue, modify, type ParseError, parseTree } from 'jsonc-parser';

/** A JSON object read from a configuration file. */
export type JsonObject = Readonly<Record<string, unknown>>;

/** Read a value as an object, treating any other shape as empty. */
export function asObject(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonObject
    : {};
}

/** Edit a JSON or JSONC file in place, keeping comments, order and unrelated entries. */
export class JsonConfig {
  #text: string;

  constructor(text: string) {
    this.#text = text;
    const errors: ParseError[] = [];
    if (parseTree(text, errors, { allowTrailingComma: true })?.type !== 'object' || errors.length) {
      throw new Error('the file is not a valid JSON object');
    }
  }

  get text(): string {
    return this.#text;
  }

  get value(): JsonObject {
    const tree = parseTree(this.#text, [], { allowTrailingComma: true });
    return asObject(tree && getNodeValue(tree));
  }

  /** Read one nested object, or an empty object when it is missing. */
  section(...path: string[]): JsonObject {
    return asObject(path.reduce<unknown>((value, key) => asObject(value)[key], this.value));
  }

  /** Set one value. `undefined` removes the entry. An equal value changes nothing. */
  set(path: (string | number)[], value: unknown): void {
    const current = path.reduce<unknown>(
      (parent, key) => Array.isArray(parent) ? parent[Number(key)] : asObject(parent)[String(key)],
      this.value,
    );
    if (JSON.stringify(current) === JSON.stringify(value)) return;
    const eol = this.#text.includes('\r\n') ? '\r\n' : '\n';
    this.#text = applyEdits(
      this.#text,
      modify(this.#text, path, value, {
        formattingOptions: { insertSpaces: true, tabSize: indentation(this.#text), eol },
      }),
    );
  }
}

function indentation(text: string): number {
  return /\n( +)"/.exec(text)?.[1].length ?? 2;
}
