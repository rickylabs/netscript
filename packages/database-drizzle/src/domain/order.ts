/** Physical names may include a dialect's double-underscore space prefix. */
export function physicalName(name: string): string {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/.test(name)) {
    throw new TypeError('Expected a lower-case physical database name.');
  }
  return name;
}

const encoder = new TextEncoder();

/** Any name that PostgreSQL accepts between quotes: up to 63 bytes without a NUL character. */
export function quotedName(name: string): string {
  const size = typeof name === 'string' ? encoder.encode(name).length : 0;
  if (size === 0 || size > 63 || name.includes('\0')) {
    throw new TypeError('Expected a database name of 1 to 63 bytes.');
  }
  return name;
}

export function identifier(name: string): string {
  if (physicalName(name).includes('__')) {
    throw new TypeError('Expected a lower-case database identifier without double underscores.');
  }
  return name;
}

export function distinct(names: readonly string[]): readonly string[] {
  const values = Array.from(names, identifier);
  if (new Set(values).size !== values.length) throw new TypeError('Duplicate database identifier.');
  return Object.freeze(values);
}

export function dependencyOrder<T>(
  nodes: readonly T[],
  key: (node: T) => string,
  dependencies: (node: T) => readonly string[],
): readonly T[] {
  const pending = nodes.map((node) => ({ node, id: key(node), required: dependencies(node) }));
  if (new Set(pending.map((entry) => entry.id)).size !== pending.length) {
    throw new TypeError('Duplicate dependency name.');
  }
  pending.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const sorted: T[] = [];
  const done = new Set<string>();
  while (pending.length) {
    const index = pending.findIndex((entry) => entry.required.every((dep) => done.has(dep)));
    if (index === -1) throw new TypeError('Missing or circular database dependency.');
    const [ready] = pending.splice(index, 1);
    sorted.push(ready.node);
    done.add(ready.id);
  }
  return Object.freeze(sorted);
}
