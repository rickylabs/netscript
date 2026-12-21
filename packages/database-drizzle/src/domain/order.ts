export function identifier(name: string): string {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/.test(name) || name.includes('__')) {
    throw new TypeError('Expected a lower-case database identifier without double underscores.');
  }
  return name;
}

export function distinct(names: readonly string[]): readonly string[] {
  if (new Set(names).size !== names.length) throw new TypeError('Duplicate database identifier.');
  return Object.freeze(names.map(identifier));
}

export function dependencyOrder<T>(
  nodes: readonly T[],
  key: (node: T) => string,
  dependencies: (node: T) => readonly string[],
): readonly T[] {
  const byName = new Map(nodes.map((node) => [key(node), node]));
  if (byName.size !== nodes.length) throw new TypeError('Duplicate dependency name.');
  const sorted: T[] = [];
  const done = new Set<string>();
  while (done.size < nodes.length) {
    const ready = [...byName.keys()].filter((id) =>
      !done.has(id) &&
      dependencies(byName.get(id)!).every((dep) => done.has(dep))
    ).sort();
    if (!ready.length) throw new TypeError('Missing or circular database dependency.');
    for (const id of ready) {
      sorted.push(byName.get(id)!);
      done.add(id);
    }
  }
  return Object.freeze(sorted);
}
