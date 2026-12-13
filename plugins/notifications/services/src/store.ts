/**
 * Shared durable `@netscript/kv` store factory for `plugins/notifications` service and processor
 * processes (`B1`).
 *
 * Refuses to fall back to ephemeral in-memory storage in production environments.
 *
 * @module
 */

import { DenoKvAdapter, type KvStore, MemoryKvAdapter } from '@netscript/kv';

/** Options for {@linkcode openNotificationsKvStore}. */
export interface OpenNotificationsKvStoreOptions {
  /** Explicit environment map (avoids ambient `Deno.env` reads in tests). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Optional pre-opened `KvStore` override (e.g. Redis/Garnet or test `MemoryKvAdapter`). */
  readonly kv?: KvStore;
}

/**
 * Open a shared durable KV store for the notifications API and background processor.
 *
 * - If `options.kv` is provided, returns it directly.
 * - If `NETSCRIPT_NOTIFICATIONS_KV_PATH` is set (or in production), opens a shared `DenoKvAdapter`
 *   so API and processor processes persist and share state across restarts.
 * - In production (`NODE_ENV=production` or `NETSCRIPT_ENV=production`), throws fail-closed if
 *   neither `options.kv` nor `NETSCRIPT_NOTIFICATIONS_KV_PATH` is configured.
 */
export async function openNotificationsKvStore(
  options: OpenNotificationsKvStoreOptions = {},
): Promise<{ readonly kv: KvStore; readonly durable: boolean }> {
  if (options.kv) {
    return { kv: options.kv, durable: true };
  }
  const env = options.env ?? {};
  const isProd = env.NODE_ENV === 'production' || env.NETSCRIPT_ENV === 'production';
  const kvPath = env.NETSCRIPT_NOTIFICATIONS_KV_PATH?.trim();

  if (kvPath) {
    const raw = await Deno.openKv(kvPath);
    return { kv: new DenoKvAdapter(raw), durable: true };
  }

  if (isProd) {
    throw new Error(
      'Notifications plugin refuses to start in production without a durable KvStore or NETSCRIPT_NOTIFICATIONS_KV_PATH.',
    );
  }

  return { kv: new MemoryKvAdapter(), durable: false };
}
