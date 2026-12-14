/**
 * Shared durable `@netscript/kv` store factory for `plugins/notifications` service and processor
 * processes (`B1` / `S-B1`).
 *
 * Registers `@netscript/kv/redis`, prefers the host's shared `PluginServiceContext.getKv()` /
 * Redis/Garnet KV, supports an explicit file-backed `NETSCRIPT_NOTIFICATIONS_KV_PATH`, and
 * strictly refuses ephemeral `:memory:` or `MemoryKvAdapter` backends in production.
 *
 * @module
 */

import '@netscript/kv/redis';

import { closeKv, DenoKvAdapter, getKv, type KvStore, MemoryKvAdapter } from '@netscript/kv';

/** Minimal host context shape accepted by {@linkcode openNotificationsKvStore}. */
export interface NotificationsKvHostContext {
  /** Host environment map. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Host-provided shared KV handle (canonical `PluginServiceContext.kv`). */
  readonly kv?: unknown;
  /** Optional lazy KV getter for custom test harnesses. */
  readonly getKv?: () => Promise<KvStore> | KvStore;
}

/** Options for {@linkcode openNotificationsKvStore}. */
export interface OpenNotificationsKvStoreOptions {
  /** Optional host-provided plugin service context exposing shared `getKv()`. */
  readonly ctx?: NotificationsKvHostContext;
  /** Explicit environment map (avoids ambient `Deno.env` reads in tests). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Optional pre-opened `KvStore` override (rejected in production if `MemoryKvAdapter`). */
  readonly kv?: KvStore;
  /** Allow ephemeral `MemoryKvAdapter` in non-production unit tests when no path is configured. */
  readonly allowEphemeralMemory?: boolean;
}

/** Result of opening the notifications backing KV store. */
export interface OpenedNotificationsKvStore {
  /** Resolved atomic-capable KV store. */
  readonly kv: KvStore;
  /** Whether the resolved backend is durable across restarts and shared across processes. */
  readonly durable: boolean;
  /** Optional close callback when this factory opened a dedicated file-backed Deno KV handle. */
  readonly close?: () => Promise<void>;
}

function isProductionEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();
  const nsEnv = env.NETSCRIPT_ENV?.trim().toLowerCase();
  return nodeEnv === 'production' || nsEnv === 'production';
}

function isEphemeralKvPath(path: string): boolean {
  const normalized = path.trim().toLowerCase();
  return normalized === ':memory:' || normalized.startsWith('file::memory:');
}

/**
 * Open a shared durable KV store for the notifications API and background processor.
 *
 * Resolution order:
 * 1. Explicit `options.kv` (refused in production if `instanceof MemoryKvAdapter`).
 * 2. Host `ctx.getKv()` when provided (refused in production if `instanceof MemoryKvAdapter`).
 * 3. `NETSCRIPT_NOTIFICATIONS_KV_PATH` file-backed `Deno.openKv` (refuses `:memory:` in production).
 * 4. Host `@netscript/kv` `getKv()` when Redis/Garnet env (`KV_REDIS_URL` / `REDIS_URL` /
 *    `ConnectionStrings__redis`) is configured.
 * 5. In non-production: deterministic shared local `.netscript/notifications.kv` (when
 *    `allowEphemeralMemory` is false) so split dev API + processor processes share state, or
 *    `MemoryKvAdapter` when `allowEphemeralMemory: true`.
 */
export async function openNotificationsKvStore(
  options: OpenNotificationsKvStoreOptions = {},
): Promise<OpenedNotificationsKvStore> {
  const env: Readonly<Record<string, string | undefined>> = {
    ...(options.ctx?.env ?? {}),
    ...(options.env ?? {}),
  };
  const isProd = isProductionEnv(env);

  if (options.kv) {
    const isMemory = options.kv instanceof MemoryKvAdapter;
    if (isProd && isMemory) {
      throw new Error(
        'Notifications plugin refuses to use an ephemeral MemoryKvAdapter in production.',
      );
    }
    return { kv: options.kv, durable: !isMemory };
  }

  if (options.ctx?.kv && typeof options.ctx.kv === 'object') {
    const candidate = options.ctx.kv as KvStore;
    const isMemory = candidate instanceof MemoryKvAdapter;
    if (isProd && isMemory) {
      throw new Error(
        'Notifications plugin refuses to use an ephemeral host MemoryKvAdapter in production.',
      );
    }
    if (typeof candidate.atomic === 'function') {
      return { kv: candidate, durable: !isMemory };
    }
  }

  if (options.ctx?.getKv) {
    const hostKv = await options.ctx.getKv();
    const isMemory = hostKv instanceof MemoryKvAdapter;
    if (isProd && isMemory) {
      throw new Error(
        'Notifications plugin refuses to use an ephemeral host MemoryKvAdapter in production.',
      );
    }
    return { kv: hostKv, durable: !isMemory };
  }

  const kvPath = env.NETSCRIPT_NOTIFICATIONS_KV_PATH?.trim();
  if (kvPath) {
    if (isProd && isEphemeralKvPath(kvPath)) {
      throw new Error(
        'Notifications plugin refuses ephemeral ":memory:" NETSCRIPT_NOTIFICATIONS_KV_PATH in production.',
      );
    }
    const raw = await Deno.openKv(kvPath);
    return {
      kv: new DenoKvAdapter(raw),
      durable: !isEphemeralKvPath(kvPath),
      close: () => {
        raw.close();
        return Promise.resolve();
      },
    };
  }

  const hasRedisEnv = Boolean(
    env.REDIS_URI?.trim() ||
      env.GARNET_URI?.trim() ||
      env.KV_REDIS_URL?.trim() ||
      env.REDIS_URL?.trim() ||
      env.ConnectionStrings__redis?.trim() ||
      env.ConnectionStrings__garnet?.trim(),
  );
  if (hasRedisEnv) {
    const hostKv = await getKv();
    const isMemory = hostKv instanceof MemoryKvAdapter;
    if (isProd && isMemory) {
      throw new Error(
        'Notifications plugin expected a durable Redis/Garnet KV store in production.',
      );
    }
    return { kv: hostKv, durable: !isMemory, close: closeKv };
  }

  if (isProd) {
    throw new Error(
      'Notifications plugin refuses to start in production without a durable KvStore, Redis/Garnet KV, or file-backed NETSCRIPT_NOTIFICATIONS_KV_PATH.',
    );
  }

  if (options.allowEphemeralMemory) {
    return { kv: new MemoryKvAdapter(), durable: false };
  }

  // Deterministic shared dev file so split API + processor processes share state out of the box
  const devDir = '.netscript';
  try {
    await Deno.mkdir(devDir, { recursive: true });
    const raw = await Deno.openKv(`${devDir}/notifications.kv`);
    return {
      kv: new DenoKvAdapter(raw),
      durable: true,
      close: () => {
        raw.close();
        return Promise.resolve();
      },
    };
  } catch (err) {
    console.warn(
      `[notifications] Falling back to ephemeral in-memory KV (failed to open ${devDir}/notifications.kv: ${
        err instanceof Error ? err.message : String(err)
      })`,
    );
    return { kv: new MemoryKvAdapter(), durable: false };
  }
}
