// Adapted from @frsh/fresh dist/server/serialization.js. See THIRD_PARTY_NOTICES.md.
import { uneval } from '../vendor/devalue/uneval.js';

export interface BootData {
  islands: { Component: unknown; props: object }[];
  signals: unknown[];
  events: { event: string; handler: unknown }[][];
}

export function isSignal(value: unknown): value is { peek(): unknown; x?: unknown } {
  return typeof value === 'object' && value !== null &&
    'brand' in value && value.brand === Symbol.for('preact-signals') &&
    'peek' in value && typeof value.peek === 'function';
}

export function isExport(value: unknown): value is {
  __FRESH_SERIALIZABLE_FUNCTION: { specifier: string; export: string | null };
} {
  return typeof value === 'function' && '__FRESH_SERIALIZABLE_FUNCTION' in value;
}

/** Serialize only marked bindings, never the page data or request state. */
export function bootScript(
  data: BootData,
  assets: Readonly<Record<string, string>> = {},
  partial = false,
  force = false,
): string {
  if (!force && !data.islands.length && !data.signals.length && !data.events.length) return '';
  const imports = new Map<string, Map<string, string>>();
  const runtime = 'fresh/internal/client';
  let nextAlias = 0;

  function alias(specifier: string, name: string): string {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new TypeError('Invalid client export name');
    if (!Object.hasOwn(assets, specifier) || !assets[specifier]) {
      throw new TypeError(`Missing client entry: ${specifier}`);
    }
    const exports = imports.get(specifier) ?? new Map<string, string>();
    imports.set(specifier, exports);
    const local = exports.get(name) ?? `_${nextAlias++}`;
    exports.set(name, local);
    return local;
  }

  const source = uneval(data, (value, recurse) => {
    if (
      (typeof value === 'function' || typeof value === 'object' && value) &&
      '__FRESH_FROM_FACTORY' in value
    ) {
      const marker = value.__FRESH_FROM_FACTORY;
      if (
        !marker || typeof marker !== 'object' || !('factory' in marker) ||
        !isExport(marker.factory) ||
        !('args' in marker) || !Array.isArray(marker.args)
      ) throw new TypeError('Invalid client factory');
      return `(${recurse(marker.factory)})(${marker.args.map(recurse).join(',')})`;
    }
    if (isExport(value)) {
      const entry = value.__FRESH_SERIALIZABLE_FUNCTION;
      return alias(entry.specifier, entry.export ?? 'default');
    }
    if (isSignal(value)) {
      if (typeof value.x === 'function') {
        throw new TypeError('Computed signals need an exported factory');
      }
      return `${alias(runtime, 'signal')}(${recurse(value.peek())})`;
    }
    return undefined;
  });
  const call = partial ? '' : `${alias(runtime, 'boot')}(data);`;
  const lines = Array.from(imports, ([specifier, entries]) => {
    const bindings = Array.from(entries, ([name, local]) => `${name} as ${local}`);
    return `import {${bindings.join(',')}} from ${uneval(assets[specifier])};`;
  });
  const attr = partial ? ' data-fresh-partial' : '';
  return `<script type="module"${attr}>${lines.join('')}const data=${source};${call}</script>`;
}
