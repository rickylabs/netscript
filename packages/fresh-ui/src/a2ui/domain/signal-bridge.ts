/**
 * Per-path `@preact/signals` reactivity bridge for {@link A2uiSurfaceStore}.
 *
 * Separates structural component-graph updates (`structureVersion`) from per-path `dataModel`
 * updates (`pathSignals`) so `updateDataModel` notifications update ONLY leaf components bound
 * to modified RFC 6901 JSON Pointer paths without remounting or re-rendering siblings.
 *
 * @module
 */

import { batch, type Signal, signal } from '@preact/signals';
import {
  type A2uiComponentNode,
  type A2uiDataScope,
  type A2uiFunctionEvalContext,
  type A2uiSurfaceState,
  type A2uiSurfaceStore,
  resolveJsonPointer,
} from '@netscript/ai/a2ui';
import type { A2uiReadonlySignal } from './registry-types.ts';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/** Reactive per-path signal adapter synchronized with a single surface in {@link A2uiSurfaceStore}. */
export interface A2uiSurfaceSignalBridge {
  /** Owning surface ID. */
  readonly surfaceId: string;
  /** Bumps ONLY when surface existence or component definitions change — NOT on `updateDataModel`. */
  readonly structureVersion: A2uiReadonlySignal<number>;
  /** Reactive boolean indicating whether the surface currently exists in the store. */
  readonly exists: A2uiReadonlySignal<boolean>;
  /** Synchronize signals with the latest immutable surface snapshot. */
  readonly sync: (state: A2uiSurfaceState | undefined) => void;
  /** Obtain a per-path signal for a normalized RFC 6901 pointer (e.g. `"/title"` or `""`). */
  readonly getPathSignal: (
    pointer: string,
    scopes?: readonly A2uiDataScope[],
  ) => A2uiReadonlySignal<unknown>;
  /**
   * Read a dynamic value (`literal`, `{ "@path": ... }`, or `{ "@call": ... }`), subscribing
   * ONLY to the referenced JSON Pointer signal(s).
   */
  readonly readDynamicValue: (
    value: unknown,
    scopes?: readonly A2uiDataScope[],
    options?: Pick<A2uiFunctionEvalContext, 'caller' | 'userActivated' | 'linkSource' | 'locale'>,
  ) => unknown;
  /** Subscribe to the underlying store and return an unsubscribe cleanup callback. */
  readonly connect: () => () => void;
  /** Read the latest non-reactive surface snapshot directly from the store. */
  readonly peekState: () => A2uiSurfaceState | undefined;
}

/**
 * Normalize a JSON Pointer (absolute `/a/b` or scope-relative `label` / `.`) into an absolute
 * RFC 6901 pointer against the innermost active template scope.
 */
export function normalizeScopedPointer(
  rawPath: string,
  scopes?: readonly A2uiDataScope[],
): string {
  const trimmed = rawPath.trim();
  if (trimmed === '' || trimmed === '/') return '';
  if (trimmed.startsWith('/')) return trimmed;
  const activeScope = scopes && scopes.length > 0 ? scopes[scopes.length - 1] : undefined;
  const base = activeScope?.basePath ?? '';
  if (trimmed === '.' || trimmed === './') return base;
  const relativePart = trimmed.startsWith('./') ? trimmed.slice(2) : trimmed;
  if (relativePart === '') return base;
  return base === '' || base === '/' ? `/${relativePart}` : `${base}/${relativePart}`;
}

/**
 * Extract every normalized RFC 6901 pointer referenced inside a dynamic value expression
 * (`{ "@path": ... }`, `{ "@call": ..., args }`, or nested object/array structures).
 */
export function extractReferencedPointers(
  value: unknown,
  scopes?: readonly A2uiDataScope[],
  out: Set<string> = new Set(),
  seen: WeakSet<object> = new WeakSet(),
): ReadonlySet<string> {
  if (value === null || typeof value !== 'object') return out;
  if (seen.has(value)) return out;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      extractReferencedPointers(value[i], scopes, out, seen);
    }
    return out;
  }

  const record = value as Record<string, unknown>;
  if (typeof record['@path'] === 'string' && Object.keys(record).length === 1) {
    out.add(normalizeScopedPointer(record['@path'], scopes));
    return out;
  }

  if (typeof record['@call'] === 'string') {
    if (record.args !== undefined) {
      extractReferencedPointers(record.args, scopes, out, seen);
      if (
        record['@call'] === 'formatString' && typeof record.args === 'object' &&
        record.args !== null
      ) {
        const template = (record.args as Record<string, unknown>).value;
        if (typeof template === 'string') {
          for (const match of template.matchAll(/\$\{([^}]+)\}/g)) {
            const expr = match[1]?.trim();
            if (expr && !expr.includes('(')) {
              out.add(normalizeScopedPointer(expr, scopes));
            }
          }
        }
      }
    }
    return out;
  }

  for (const key of Object.keys(record)) {
    if (FORBIDDEN_SEGMENTS.has(key)) continue;
    extractReferencedPointers(record[key], scopes, out, seen);
  }
  return out;
}

/** Cycle-safe structural equality check used to prevent spurious signal notifications. */
export function areValuesStructurallyEqual(
  left: unknown,
  right: unknown,
  depth = 0,
): boolean {
  if (Object.is(left, right)) return true;
  if (depth > 16) return false;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let i = 0; i < left.length; i++) {
      if (!areValuesStructurallyEqual(left[i], right[i], depth + 1)) return false;
    }
    return true;
  }
  const leftObj = left as Record<string, unknown>;
  const rightObj = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftObj);
  const rightKeys = Object.keys(rightObj);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let i = 0; i < leftKeys.length; i++) {
    const key = leftKeys[i];
    if (!Object.hasOwn(rightObj, key)) return false;
    if (!areValuesStructurallyEqual(leftObj[key], rightObj[key], depth + 1)) return false;
  }
  return true;
}

function areComponentMapsEqual(
  prev: ReadonlyMap<string, A2uiComponentNode> | undefined,
  next: ReadonlyMap<string, A2uiComponentNode> | undefined,
): boolean {
  if (prev === next) return true;
  if (!prev || !next || prev.size !== next.size) return false;
  for (const [id, prevNode] of prev.entries()) {
    const nextNode = next.get(id);
    if (!nextNode) return false;
    if (prevNode === nextNode) continue;
    if (!areValuesStructurallyEqual(prevNode, nextNode)) return false;
  }
  return true;
}

function resolveSnapshotPointer(
  state: A2uiSurfaceState | undefined,
  pointer: string,
): unknown {
  if (!state) return undefined;
  if (pointer === '') return state.dataModel;
  return resolveJsonPointer(state.dataModel, pointer);
}

/**
 * Create a per-path `@preact/signals` bridge for one surface in an {@link A2uiSurfaceStore}.
 *
 * @param store Backing A2UI surface store.
 * @param surfaceId Target surface ID.
 * @returns Reactive per-path signal bridge.
 */
export function createA2uiSurfaceSignalBridge(
  store: A2uiSurfaceStore,
  surfaceId: string,
): A2uiSurfaceSignalBridge {
  const initialState = store.getSurface(surfaceId);
  const structureVersion: Signal<number> = signal(0);
  const exists: Signal<boolean> = signal(initialState !== undefined);
  const pathSignals = new Map<string, Signal<unknown>>();

  let lastComponents: ReadonlyMap<string, A2uiComponentNode> | undefined = initialState?.components;
  let lastCatalogId: string | undefined = initialState?.catalogId;
  let lastRootReady = initialState?.isRootReady ?? false;

  const sync = (nextState: A2uiSurfaceState | undefined): void => {
    const nextExists = nextState !== undefined;
    const structureChanged = nextExists !== exists.peek() ||
      nextState?.catalogId !== lastCatalogId ||
      (nextState?.isRootReady ?? false) !== lastRootReady ||
      !areComponentMapsEqual(lastComponents, nextState?.components);

    lastComponents = nextState?.components;
    lastCatalogId = nextState?.catalogId;
    lastRootReady = nextState?.isRootReady ?? false;

    batch(() => {
      if (exists.peek() !== nextExists) {
        exists.value = nextExists;
      }
      if (structureChanged) {
        structureVersion.value = structureVersion.peek() + 1;
      }
      for (const [pointer, pathSig] of pathSignals.entries()) {
        const nextVal = resolveSnapshotPointer(nextState, pointer);
        if (!areValuesStructurallyEqual(pathSig.peek(), nextVal)) {
          pathSig.value = nextVal;
        }
      }
    });
  };

  const getPathSignal = (
    rawPath: string,
    scopes?: readonly A2uiDataScope[],
  ): A2uiReadonlySignal<unknown> => {
    const normalized = normalizeScopedPointer(rawPath, scopes);
    let existing = pathSignals.get(normalized);
    if (!existing) {
      existing = signal(resolveSnapshotPointer(store.getSurface(surfaceId), normalized));
      pathSignals.set(normalized, existing);
    }
    return existing;
  };

  const readDynamicValue = (
    value: unknown,
    scopes?: readonly A2uiDataScope[],
    options?: Pick<A2uiFunctionEvalContext, 'caller' | 'userActivated' | 'linkSource' | 'locale'>,
  ): unknown => {
    const pointers = extractReferencedPointers(value, scopes);
    for (const pointer of pointers) {
      // Accessing `.value` registers a fine-grained @preact/signals subscription for THIS pointer only.
      void getPathSignal(pointer).value;
    }
    if (pointers.size === 0 && (typeof value !== 'object' || value === null)) {
      return value;
    }
    return store.evaluateDynamicValue(surfaceId, value, scopes, options);
  };

  const connect = (): () => void => {
    sync(store.getSurface(surfaceId));
    return store.subscribe((changedSurfaceId, state) => {
      if (changedSurfaceId === surfaceId) {
        sync(state);
      }
    });
  };

  const peekState = (): A2uiSurfaceState | undefined => store.getSurface(surfaceId);

  return {
    surfaceId,
    structureVersion,
    exists,
    sync,
    getPathSignal,
    readDynamicValue,
    connect,
    peekState,
  };
}
