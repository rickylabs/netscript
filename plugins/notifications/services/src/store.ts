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

/** Return true when `NODE_ENV` or `NETSCRIPT_ENV` indicates a production runtime. */
export function isProductionEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();
  const nsEnv = env.NETSCRIPT_ENV?.trim().toLowerCase();
  return nodeEnv === 'production' || nsEnv === 'production';
}

/** Parsed subset of `runtime/notifications.schema.json` runtime configuration. */
export interface NotificationsRuntimeConfig {
  readonly appOrigin?: string;
  readonly defaultLocale?: string;
  readonly maxBindingsPerPrincipal?: number;
  readonly maxBindingsPerCapabilityGrant?: number;
  readonly retentionDays?: number;
}

/**
 * Load optional JSON runtime configuration from `NETSCRIPT_NOTIFICATIONS_CONFIG_PATH` (matching
 * `runtime/notifications.schema.json`). Returns `{}` when the env var is unset.
 */
export async function loadNotificationsRuntimeConfig(
  env: Readonly<Record<string, string | undefined>>,
): Promise<NotificationsRuntimeConfig> {
  const configPath = env.NETSCRIPT_NOTIFICATIONS_CONFIG_PATH?.trim();
  if (!configPath) return {};
  const rawText = await Deno.readTextFile(configPath);
  const parsed: unknown = JSON.parse(rawText);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      `Invalid notifications runtime config at "${configPath}": expected a JSON object.`,
    );
  }
  const obj = parsed as Record<string, unknown>;
  return {
    ...(typeof obj.appOrigin === 'string' && obj.appOrigin.trim().length > 0
      ? { appOrigin: obj.appOrigin.trim() }
      : {}),
    ...(typeof obj.defaultLocale === 'string' && obj.defaultLocale.trim().length > 0
      ? { defaultLocale: obj.defaultLocale.trim() }
      : {}),
    ...(typeof obj.maxBindingsPerPrincipal === 'number' &&
        Number.isInteger(obj.maxBindingsPerPrincipal) &&
        obj.maxBindingsPerPrincipal >= 1
      ? { maxBindingsPerPrincipal: obj.maxBindingsPerPrincipal }
      : {}),
    ...(typeof obj.maxBindingsPerCapabilityGrant === 'number' &&
        Number.isInteger(obj.maxBindingsPerCapabilityGrant) &&
        obj.maxBindingsPerCapabilityGrant >= 1
      ? { maxBindingsPerCapabilityGrant: obj.maxBindingsPerCapabilityGrant }
      : {}),
    ...(typeof obj.retentionDays === 'number' &&
        Number.isInteger(obj.retentionDays) &&
        obj.retentionDays >= 1
      ? { retentionDays: obj.retentionDays }
      : {}),
  };
}

/**
 * Resolve the allowlisted application origin used to validate inbox `href` and Declarative Web Push
 * `navigate` URLs.
 *
 * In production (`NODE_ENV=production` or `NETSCRIPT_ENV=production`), fails fast at startup when
 * `NETSCRIPT_NOTIFICATIONS_APP_ORIGIN` (or explicit `appOrigin` / `runtimeConfig.appOrigin`) is
 * missing or points at a `.local` placeholder such as `https://app.local`.
 */
export function resolveNotificationsAppOrigin(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly appOrigin?: string;
  readonly runtimeConfig?: NotificationsRuntimeConfig;
}): string {
  const candidate = options.appOrigin?.trim() ||
    options.env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN?.trim() ||
    options.runtimeConfig?.appOrigin?.trim();
  const isProd = isProductionEnv(options.env);

  if (!candidate) {
    if (isProd) {
      throw new Error(
        'Notifications plugin refuses to start in production without NETSCRIPT_NOTIFICATIONS_APP_ORIGIN (or explicit appOrigin).',
      );
    }
    return 'https://app.local';
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid notifications appOrigin "${candidate}": expected an http(s) origin.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Invalid notifications appOrigin "${candidate}": protocol must be http or https.`,
    );
  }
  if (isProd && (parsed.hostname === 'app.local' || parsed.hostname.endsWith('.local'))) {
    throw new Error(
      `Notifications plugin refuses placeholder ".local" appOrigin "${candidate}" in production.`,
    );
  }
  return parsed.origin;
}

/**
 * Resolve notification retention window in hours from explicit option, environment variables
 * (`NETSCRIPT_NOTIFICATIONS_RETENTION_HOURS` / `NETSCRIPT_NOTIFICATIONS_RETENTION_DAYS`), or
 * runtime config (`retentionDays`). Returns `undefined` when unset so core defaults apply.
 */
export function resolveNotificationsRetentionHours(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly retentionHours?: number;
  readonly runtimeConfig?: NotificationsRuntimeConfig;
}): number | undefined {
  if (options.retentionHours !== undefined) {
    if (!Number.isFinite(options.retentionHours) || options.retentionHours <= 0) {
      throw new RangeError(
        `Notifications retentionHours must be a positive number, got ${options.retentionHours}.`,
      );
    }
    return options.retentionHours;
  }
  const rawHours = options.env.NETSCRIPT_NOTIFICATIONS_RETENTION_HOURS?.trim();
  if (rawHours) {
    const parsed = Number(rawHours);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new RangeError(
        `NETSCRIPT_NOTIFICATIONS_RETENTION_HOURS must be a positive number, got "${rawHours}".`,
      );
    }
    return parsed;
  }
  const rawDays = options.env.NETSCRIPT_NOTIFICATIONS_RETENTION_DAYS?.trim();
  if (rawDays) {
    const parsed = Number(rawDays);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new RangeError(
        `NETSCRIPT_NOTIFICATIONS_RETENTION_DAYS must be a positive number, got "${rawDays}".`,
      );
    }
    return parsed * 24;
  }
  if (options.runtimeConfig?.retentionDays !== undefined) {
    return options.runtimeConfig.retentionDays * 24;
  }
  return undefined;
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
