/**
 * Package-private composition-root `AsyncLocalStorage.snapshot()` management,
 * detached execution helper, and lossless `.in-process.localhost` origin resolver.
 *
 * Never captures `AsyncLocalStorage.snapshot()` during top-level module evaluation.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import {
  type Context,
  hasActiveSpan,
  isActiveContextRoot,
  withContext,
} from '@netscript/telemetry/context';
import { InProcessServiceError } from './registry.ts';

const FAST_PATH_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ROOT_SNAPSHOT_SYMBOL = Symbol.for('@netscript/sdk/in-process/root-snapshot');
const ACTIVE_STORE_PROBES_SYMBOL = Symbol.for('@netscript/async-context/active-store-probes');

/** Package-private runner returned by `AsyncLocalStorage.snapshot()`. */
export type RootAsyncSnapshot = <T>(fn: () => T) => T;

interface ActiveAsyncStoreProbe {
  readonly name: string;
  readonly isActive: () => boolean;
}

function isActiveStoreProbe(candidate: unknown): candidate is ActiveAsyncStoreProbe {
  if (candidate === null || typeof candidate !== 'object') return false;
  return typeof Reflect.get(candidate, 'name') === 'string' &&
    typeof Reflect.get(candidate, 'isActive') === 'function';
}

function findActiveRootContextViolations(): readonly string[] {
  const active: string[] = [];
  if (hasActiveSpan()) {
    active.push('otel.activeSpan');
  } else if (!isActiveContextRoot()) {
    active.push('otel.activeContext');
  }

  const probes: unknown = Reflect.get(globalThis, ACTIVE_STORE_PROBES_SYMBOL);
  if (probes instanceof Set) {
    for (const candidate of probes) {
      if (!isActiveStoreProbe(candidate)) continue;
      let isActive = true;
      try {
        isActive = Boolean(candidate.isActive());
      } catch {
        // Fail closed if a registered probe throws while inspecting active state.
        isActive = true;
      }
      if (isActive) {
        active.push(candidate.name);
      }
    }
  }

  return active;
}

/**
 * Capture the clean root `AsyncLocalStorage.snapshot()` at a guaranteed composition root
 * (outside any active request scope, never at module load).
 *
 * Fails closed with `InProcessServiceError('IN_PROCESS_ROOT_CONTEXT_ACTIVE')` if an
 * OpenTelemetry span/context or any registered framework/application ALS store is active
 * at capture time, without caching a contaminated snapshot.
 *
 * @returns Captured root `AsyncLocalStorage.snapshot()` runner.
 * @throws {InProcessServiceError} With code `IN_PROCESS_ROOT_CONTEXT_ACTIVE` when called inside active async context.
 * @example
 * ```ts
 * import { captureInProcessRootSnapshot } from '@netscript/sdk/in-process';
 *
 * // Call once at composition-root startup before handling requests.
 * captureInProcessRootSnapshot();
 * ```
 */
export function captureInProcessRootSnapshot(): <T>(fn: () => T) => T {
  const existing: unknown = Reflect.get(globalThis, ROOT_SNAPSHOT_SYMBOL);
  if (typeof existing === 'function') {
    return existing as RootAsyncSnapshot;
  }

  const active = findActiveRootContextViolations();
  if (active.length > 0) {
    throw new InProcessServiceError(
      'IN_PROCESS_ROOT_CONTEXT_ACTIVE',
      `Refused to capture in-process root snapshot inside active async context (${
        active.join(', ')
      }). Capture at composition root before handling requests.`,
    );
  }

  const snapshot = AsyncLocalStorage.snapshot() as RootAsyncSnapshot;
  Reflect.set(globalThis, ROOT_SNAPSHOT_SYMBOL, snapshot);
  return snapshot;
}

/** Package-private test helper to clear the cached composition-root snapshot slot. */
export function resetInProcessRootSnapshotForTest(): void {
  Reflect.deleteProperty(globalThis, ROOT_SNAPSHOT_SYMBOL);
}

/** Resolve an explicit or composition-root snapshot, failing closed if active context is present. */
export function resolveRootAsyncSnapshot(explicit?: RootAsyncSnapshot): RootAsyncSnapshot {
  if (explicit !== undefined) {
    if (typeof explicit !== 'function') {
      throw new TypeError('In-process transport rootSnapshot must be a function.');
    }
    return explicit;
  }
  const existing: unknown = Reflect.get(globalThis, ROOT_SNAPSHOT_SYMBOL);
  if (typeof existing === 'function') {
    return existing as RootAsyncSnapshot;
  }
  return captureInProcessRootSnapshot();
}

/** Execute `fn` detached from caller ALS stores and OTel spans under `snapshot` and `serviceCtx`. */
export function runDetached<T>(
  snapshot: RootAsyncSnapshot,
  serviceCtx: Context,
  fn: () => T,
): T {
  return snapshot(() => withContext(serviceCtx, fn));
}

function encodeUtf16LeCodeUnits(value: string): Uint8Array {
  // Losslessly encode every UTF-16 code unit so distinct JS strings (including
  // unpaired surrogates vs U+FFFD) never collide through UTF-8 replacement.
  const bytes = new Uint8Array(value.length * 2);
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    bytes[index * 2] = codeUnit & 0xff;
    bytes[index * 2 + 1] = codeUnit >>> 8;
  }
  return bytes;
}

/**
 * Derive a deterministic, collision-free per-service RFC 6761 `.in-process.localhost` origin.
 *
 * Valid lowercase LDH service names (excluding `x-` and Punycode `xn--`) map directly to
 * `https://<serviceName>.in-process.localhost`; all other names hash their exact UTF-16LE
 * code-unit bytes to `https://x-<sha256Hex32>.in-process.localhost`.
 */
export function resolveInProcessOrigin(serviceName: string): URL {
  if (
    FAST_PATH_LABEL_RE.test(serviceName) &&
    !serviceName.startsWith('x-') &&
    !serviceName.startsWith('xn--')
  ) {
    return new URL(`https://${serviceName}.in-process.localhost`);
  }
  const digest = createHash('sha256')
    .update(encodeUtf16LeCodeUnits(serviceName))
    .digest('hex')
    .slice(0, 32);
  return new URL(`https://x-${digest}.in-process.localhost`);
}
