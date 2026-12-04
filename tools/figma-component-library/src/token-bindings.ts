import type { FigmaCollection } from '../../../packages/fresh-ui/tokens.ts';
import { BINDING_FIELDS, type TokenBinding } from './contract.ts';

/** Semantic collections preserve theme routing; backing palette/theme collections are never targets. */
export const ROLE_COLLECTIONS = ['Scheme', 'Theme set', 'Density'] as const;
const MAX_EXPANSIONS = 128;

function alternatives(segment: string, limit: number): string[] {
  const siblings = segment.split('|');
  if (siblings.length > limit) throw new Error('Token role expansion limit');
  const first = siblings[0];
  const expanded: string[] = [];
  for (const sibling of siblings) {
    const suffix = first.includes('-') && sibling.length < first.length && !sibling.includes('-')
      ? first.slice(0, first.lastIndexOf('-') + 1) + sibling
      : sibling;
    if (/^[0-9]+\.\.[0-9]+$/.test(suffix)) {
      if (!/^(?:0|[1-9][0-9]*)\.\.(?:0|[1-9][0-9]*)$/.test(suffix)) {
        throw new Error('Invalid token role range: leading zeros');
      }
      const [start, end] = suffix.split('..').map(Number);
      if (
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end ||
        end - start >= MAX_EXPANSIONS
      ) {
        throw new Error('Invalid token role range');
      }
      const count = end - start + 1;
      if (expanded.length + count > limit) throw new Error('Token role expansion limit');
      for (let index = 0; index < count; index++) expanded.push(String(start + index));
    } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(suffix)) {
      throw new Error(`Malformed token role segment: ${segment}`);
    } else {
      if (expanded.length + 1 > limit) throw new Error('Token role expansion limit');
      expanded.push(suffix);
    }
  }
  return expanded;
}

/** Expand ranges and alternatives. A trailing wildcard is resolved against token identities later. */
export function expandTokenRole(role: string): readonly string[] {
  const name = role.startsWith('SF:') ? role.slice(3) : role;
  const wildcard = name.endsWith('/*');
  const path = wildcard ? name.slice(0, -2) : name;
  let paths = [''];
  for (const segment of path.split('/')) {
    const remaining = Math.floor(MAX_EXPANSIONS / paths.length);
    if (remaining < 1) throw new Error('Token role expansion limit');
    const choices = alternatives(segment, remaining);
    if (paths.length * choices.length > MAX_EXPANSIONS) {
      throw new Error('Token role expansion limit');
    }
    paths = paths.flatMap((prefix) =>
      choices.map((value) => prefix ? `${prefix}/${value}` : value)
    );
  }
  if (new Set(paths).size !== paths.length) {
    throw new Error(`Duplicate token role expansion: ${role}`);
  }
  return wildcard ? paths.map((path) => `${path}/*`) : paths;
}

/** Resolve every expanded role exactly; missing variables never become literals or loose matches. */
export function resolveBindings(
  roles: readonly string[],
  collections: readonly FigmaCollection[],
): readonly TokenBinding[] {
  const bindings: TokenBinding[] = [];
  for (const role of [...roles].sort()) {
    const order = role.startsWith('SF:') ? ['Theme set'] : ROLE_COLLECTIONS;
    const eligible = order.flatMap((name) => collections.filter((c) => c.collection === name));
    const variables: string[] = [];
    for (const path of expandTokenRole(role)) {
      if (!path.endsWith('/*')) {
        if (variables.length + 1 > MAX_EXPANSIONS) throw new Error('Token role expansion limit');
        variables.push(path);
        continue;
      }
      const prefix = path.slice(0, -1);
      const names = new Set<string>();
      for (const c of eligible) {
        for (const v of c.variables) {
          if (v.name.startsWith(prefix) && !v.name.slice(prefix.length).includes('/')) {
            if (!names.has(v.name)) {
              if (variables.length + names.size + 1 > MAX_EXPANSIONS) {
                throw new Error('Token role expansion limit');
              }
              names.add(v.name);
            }
          }
        }
      }
      if (names.size === 0) throw new Error(`Missing token binding: ${role} -> ${path}`);
      variables.push(...[...names].sort());
    }
    for (const variable of variables) {
      const collection = eligible.find((c) => c.variables.some((v) => v.name === variable));
      const entry = collection?.variables.find((v) => v.name === variable);
      if (!collection || !entry) throw new Error(`Missing token binding: ${role} -> ${variable}`);
      bindings.push({
        role,
        collection: collection.collection,
        variable,
        type: entry.type,
        field: BINDING_FIELDS[entry.type],
        ...(entry.codeSyntax ? { codeSyntax: entry.codeSyntax } : {}),
      });
    }
  }
  const identities = bindings.map((b) => `${b.collection}/${b.variable}`);
  if (new Set(identities).size !== identities.length) throw new Error('Duplicate token binding');
  return bindings;
}
