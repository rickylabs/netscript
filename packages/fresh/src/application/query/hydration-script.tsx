/**
 * Query hydration script and boundary components for advanced SSR handoff.
 *
 * The recommended Fresh island bridge remains passing `initialData` through
 * island props. These components support the full QueryClient dehydration path
 * when a route needs to prefetch several queries into one serialized state.
 *
 * @module
 */

import { QueryClientProvider } from '@tanstack/preact-query';
import { useEffect, useMemo } from 'preact/hooks';
import { getQueryClientHydrationConfig } from '@netscript/sdk/query-client/hydration';
import { useIslandClient } from './query-island.tsx';
import {
  applyPreparedState,
  type hydrateFromDehydrated,
  prepareDehydratedState,
} from './hydration.ts';
import type { DehydratedState, IslandQueryClient, QueryIslandChildren } from './query-types.ts';

/** Default script id used for serialized NetScript query state. */
export const DEFAULT_QUERY_HYDRATION_SCRIPT_ID = '__netscript_query_state__';

/** Props for `QueryHydrationScript`. */
export interface QueryHydrationScriptProps {
  /** Dehydrated QueryClient state to serialize into the document. */
  state: DehydratedState;
  /** Script element id used by `HydrationBoundary`. */
  id?: string;
}

/** Props for `HydrationBoundary`. */
export interface HydrationBoundaryProps {
  /** Named handlers used to serialize data in the loader. */
  serializer?: NonNullable<Parameters<typeof hydrateFromDehydrated>[2]>['serializer'];
  /** Island content rendered after hydration is scheduled. */
  children: QueryIslandChildren;
  /** Script element id to read when `state` is not provided directly. */
  id?: string;
  /** Dehydrated state passed directly as a prop. */
  state?: DehydratedState;
  /** QueryClient override for tests or advanced app shells. */
  queryClient?: IslandQueryClient;
}

/** Render a JSON script tag containing dehydrated query state. */
export function QueryHydrationScript({
  state,
  id = DEFAULT_QUERY_HYDRATION_SCRIPT_ID,
}: QueryHydrationScriptProps): object {
  return (
    <script
      id={id}
      type='application/json'
      data-netscript-query-state='true'
      dangerouslySetInnerHTML={{ __html: serializeDehydratedState(state) }}
    />
  );
}

/** Hydrate the island QueryClient from direct state or a JSON script tag. */
export function HydrationBoundary({
  children,
  id = DEFAULT_QUERY_HYDRATION_SCRIPT_ID,
  state,
  queryClient,
  serializer,
}: HydrationBoundaryProps): object {
  const client = useIslandClient(queryClient);
  const script = state === undefined ? globalThis.document?.getElementById(id) : undefined;
  const raw = script ? script.textContent ?? '' : undefined;

  const deferred = useMemo(() => {
    if (state === undefined && raw === undefined) return;
    let snapshot: unknown = state;
    if (raw !== undefined) {
      try {
        snapshot = JSON.parse(raw);
      } catch (cause) {
        throw new TypeError('Malformed JSON in query hydration script #' + id, { cause });
      }
    }
    const config = serializer ?? getQueryClientHydrationConfig(client)?.serializer;
    const { queries, mutations } = prepareDehydratedState(client, snapshot, config);
    const fingerprint = mutations.length
      ? canonicalMutationsFingerprint(mutations, config?.handlers)
      : undefined;
    const cache = client.getQueryCache();
    const missing = [];
    const updates = [];
    for (const query of queries) {
      const present = cache.get(query.queryHash);
      if (!present) missing.push(query);
      else if (query.state.dataUpdatedAt > present.state.dataUpdatedAt) updates.push(query);
    }
    // A first render needs the new data immediately. Updating an observed query
    // during render could notify another island before this render commits.
    if (missing.length) applyPreparedState(client, { queries: missing, mutations: [] });
    return { queries: updates, mutations, fingerprint };
  }, [state, raw, id, client, serializer]);

  useEffect(() => {
    if (!deferred) return;
    const { queries, mutations, fingerprint } = deferred;
    const seen = fingerprint === undefined
      ? undefined
      : seenMutationSnapshotsByClient.get(client) ?? new Set<string>();
    const repeat = fingerprint !== undefined && seen?.has(fingerprint);
    if (queries.length || (!repeat && mutations.length)) {
      applyPreparedState(client, { queries, mutations: repeat ? [] : mutations });
    }
    if (seen && fingerprint !== undefined) {
      seen.delete(fingerprint);
      seen.add(fingerprint);
      if (seen.size > MAX_SEEN_MUTATION_SNAPSHOTS) seen.delete(seen.values().next().value!);
      seenMutationSnapshotsByClient.set(client, seen);
    }
  }, [client, deferred]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function serializeDehydratedState(state: DehydratedState): string {
  return JSON.stringify(state).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
    .replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

// Opaque instances with private fields have no public value to fingerprint.
// Weak identity distinguishes them without retaining the original instance.
const opaqueInstanceIds = new WeakMap<object, number>();
let nextOpaqueInstanceId = 1;
function getOpaqueInstanceId(obj: object): number {
  let id = opaqueInstanceIds.get(obj);
  if (id === undefined) {
    id = nextOpaqueInstanceId++;
    opaqueInstanceIds.set(obj, id);
  }
  return id;
}

interface FingerprintSerializerHandler {
  condition(value: unknown): boolean;
  serialize(value: never): unknown;
}

// Compare snapshots from props and script tags by value while keeping distinct
// types, cycles and handler-defined representations separate.
function encodeCanonicalMutationValue(
  value: unknown,
  ancestors: object[],
  activeHandlers?: readonly (readonly [string, FingerprintSerializerHandler])[],
): unknown {
  if (value === null) return ['null'];
  if (value === undefined) return ['undef'];
  switch (typeof value) {
    case 'boolean':
      return ['bool', value];
    case 'string':
      return ['str', value];
    case 'number':
      if (Number.isNaN(value)) return ['num', 'NaN'];
      if (Object.is(value, -0)) return ['num', '-0'];
      if (!Number.isFinite(value)) return ['num', value > 0 ? 'Infinity' : '-Infinity'];
      return ['num', value];
    case 'bigint':
      return ['bigint', value.toString()];
    case 'symbol':
      return ['sym', String(value)];
    case 'function':
      return ['fn', value.name];
    case 'object':
      break;
  }
  const obj = value as object;
  const cycleIdx = ancestors.indexOf(obj);
  if (cycleIdx !== -1) {
    return ['cycle', ancestors.length - 1 - cycleIdx];
  }
  ancestors.push(obj);
  try {
    if (activeHandlers) {
      for (const [handlerKey, handler] of activeHandlers) {
        if (handler.condition(obj)) {
          return [
            'handler',
            handlerKey,
            encodeCanonicalMutationValue(
              handler.serialize(obj as never),
              ancestors,
              activeHandlers,
            ),
          ];
        }
      }
    }
    if (obj instanceof Date) {
      return ['date', Number.isNaN(obj.getTime()) ? 'Invalid' : obj.toISOString()];
    }
    if (obj instanceof URL) return ['url', obj.href];
    if (obj instanceof RegExp) return ['regexp', obj.source, obj.flags];
    if (ArrayBuffer.isView(obj)) {
      const bytes = new Uint8Array(obj.buffer, obj.byteOffset, obj.byteLength);
      return ['bin', obj.constructor?.name ?? 'TypedArray', Array.from(bytes)];
    }
    if (obj instanceof ArrayBuffer) {
      return ['bin', 'ArrayBuffer', Array.from(new Uint8Array(obj))];
    }
    if (obj instanceof Set) {
      return [
        'set',
        [...obj].map((entry) => encodeCanonicalMutationValue(entry, ancestors, activeHandlers)),
      ];
    }
    if (obj instanceof Map) {
      return [
        'map',
        [...obj.entries()].map(([k, v]) => [
          encodeCanonicalMutationValue(k, ancestors, activeHandlers),
          encodeCanonicalMutationValue(v, ancestors, activeHandlers),
        ]),
      ];
    }
    if (obj instanceof Error) {
      const cause = (obj as { cause?: unknown }).cause;
      return [
        'err',
        obj.name,
        obj.message,
        encodeCanonicalMutationValue(cause, ancestors, activeHandlers),
      ];
    }
    if (Array.isArray(obj)) {
      return [
        'arr',
        obj.map((item) => encodeCanonicalMutationValue(item, ancestors, activeHandlers)),
      ];
    }
    const proto = Object.getPrototypeOf(obj);
    const isPlain = proto === Object.prototype || proto === null;
    const rec = obj as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    if (isPlain) {
      const entries: unknown[] = [];
      for (const k of keys) {
        if (rec[k] !== undefined) {
          entries.push([k, encodeCanonicalMutationValue(rec[k], ancestors, activeHandlers)]);
        }
      }
      return ['obj', entries];
    }
    const ctorName = obj.constructor?.name ?? 'Object';
    if (typeof (rec as { toJSON?: unknown }).toJSON === 'function') {
      return [
        'inst-json',
        ctorName,
        encodeCanonicalMutationValue(
          (rec as { toJSON: () => unknown }).toJSON(),
          ancestors,
          activeHandlers,
        ),
      ];
    }
    if (keys.length === 0) {
      return ['opaque-inst', ctorName, getOpaqueInstanceId(obj)];
    }
    const entries = keys.map((k) => [
      k,
      encodeCanonicalMutationValue(rec[k], ancestors, activeHandlers),
    ]);
    return ['inst', ctorName, entries];
  } finally {
    ancestors.pop();
  }
}

/** Compare paused mutation snapshots across properties and serialized scripts. */
export function canonicalMutationsFingerprint(
  mutations: readonly unknown[],
  serializerHandlers?: Readonly<Record<string, FingerprintSerializerHandler | undefined>>,
): string {
  const activeHandlers = serializerHandlers
    ? Object.entries(serializerHandlers)
      .filter((entry): entry is [string, FingerprintSerializerHandler] => entry[1] !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
    : undefined;
  return JSON.stringify(encodeCanonicalMutationValue(mutations, [], activeHandlers));
}

// Module-scoped bounded per-client mutation snapshot registry (auto-GC'd with client; LRU cap = 64)
const MAX_SEEN_MUTATION_SNAPSHOTS = 64;
const seenMutationSnapshotsByClient = new WeakMap<IslandQueryClient, Set<string>>();
