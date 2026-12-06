/**
 * Internal factory helpers for wiring `PostgresAdapter` options into `@prisma/adapter-pg` / `pg.Pool`.
 */

import { PrismaPg } from '@prisma/adapter-pg';
import type {
  PostgresConnectedDriverAdapter,
  PostgresConnectionOptions,
  PostgresDriverAdapter,
} from '../../adapters/postgres.adapter.ts';

/**
 * Subset of `pg.PoolConfig` forwarded from `PostgresConnectionOptions` to `@prisma/adapter-pg`.
 */
export interface PostgresPoolConfig {
  /** PostgreSQL connection URI. */
  connectionString: string;
  /** Maximum number of clients in the `pg` pool (`poolSize`). */
  max?: number;
  /** Connection timeout in milliseconds (`timeout`). */
  connectionTimeoutMillis?: number;
  /** PostgreSQL `application_name` session parameter (`applicationName`). */
  application_name?: string;
}

/**
 * Options forwarded as the second argument to `new PrismaPg(poolConfig, options)`.
 */
export interface PrismaPgFactoryOptions {
  /** Default PostgreSQL schema reported via `getConnectionInfo().schemaName`. */
  schema?: string;
}

/**
 * Structural constructor type for `@prisma/adapter-pg`'s `PrismaPg` factory (injectable for tests).
 */
export type PrismaPgFactoryConstructor = new (
  poolConfig: PostgresPoolConfig,
  options?: PrismaPgFactoryOptions,
) => PostgresDriverAdapter;

/**
 * Build the `pg.PoolConfig` forwarded to `@prisma/adapter-pg`.
 *
 * Maps `poolSize` -> `max`, `timeout` -> `connectionTimeoutMillis`, and
 * `applicationName` -> `application_name`.
 */
export function buildPostgresPoolConfig(
  connectionString: string,
  options: PostgresConnectionOptions,
): PostgresPoolConfig {
  const poolConfig: PostgresPoolConfig = { connectionString };

  if (options.poolSize !== undefined) {
    if (!Number.isInteger(options.poolSize) || options.poolSize < 1) {
      throw new RangeError(`poolSize must be a positive integer, received ${options.poolSize}`);
    }
    poolConfig.max = options.poolSize;
  }

  if (options.timeout !== undefined) {
    if (!Number.isFinite(options.timeout) || options.timeout < 0) {
      throw new RangeError(
        `timeout must be a non-negative finite number, received ${options.timeout}`,
      );
    }
    poolConfig.connectionTimeoutMillis = options.timeout;
  }

  if (options.applicationName) {
    poolConfig.application_name = options.applicationName;
  }

  return poolConfig;
}

/**
 * Build the `PrismaPgOptions` forwarded as the second argument to `new PrismaPg(...)`.
 */
export function buildPrismaPgOptions(
  options: PostgresConnectionOptions,
): PrismaPgFactoryOptions | undefined {
  if (!options.schema) {
    return undefined;
  }
  return { schema: options.schema };
}

function wrapConnectedAdapter(
  connected: PostgresConnectedDriverAdapter,
  adapterName: string,
): PostgresConnectedDriverAdapter {
  const wrapped: PostgresConnectedDriverAdapter = {
    provider: 'postgres',
    adapterName,
    queryRaw: (query) => connected.queryRaw(query),
    executeRaw: (query) => connected.executeRaw(query),
    executeScript: (script) => connected.executeScript(script),
    async startTransaction(isolationLevel) {
      const tx = await connected.startTransaction(isolationLevel);
      return {
        provider: 'postgres',
        adapterName,
        options: tx.options,
        queryRaw: (query) => tx.queryRaw(query),
        executeRaw: (query) => tx.executeRaw(query),
        commit: () => tx.commit(),
        rollback: () => tx.rollback(),
        ...(tx.createSavepoint
          ? { createSavepoint: (name: string) => tx.createSavepoint!(name) }
          : {}),
        ...(tx.rollbackToSavepoint
          ? { rollbackToSavepoint: (name: string) => tx.rollbackToSavepoint!(name) }
          : {}),
        ...(tx.releaseSavepoint
          ? { releaseSavepoint: (name: string) => tx.releaseSavepoint!(name) }
          : {}),
      };
    },
    dispose: () => connected.dispose(),
  };

  if (connected.getConnectionInfo) {
    wrapped.getConnectionInfo = () => connected.getConnectionInfo!();
  }
  if (connected.underlyingDriver) {
    wrapped.underlyingDriver = () => connected.underlyingDriver!();
  }

  return wrapped;
}

/**
 * Instantiate the Prisma 7 PostgreSQL driver adapter factory from `PostgresConnectionOptions`.
 */
export function createPostgresDriverAdapter(
  connectionString: string,
  options: PostgresConnectionOptions,
  PrismaPgCtor: PrismaPgFactoryConstructor = PrismaPg as PrismaPgFactoryConstructor,
): PostgresDriverAdapter {
  const poolConfig = buildPostgresPoolConfig(connectionString, options);
  const pgOptions = buildPrismaPgOptions(options);
  const customAdapterName = options.adapterName?.trim();

  if (options.adapterName !== undefined && !customAdapterName) {
    throw new RangeError('adapterName must be a non-empty string when provided');
  }

  const factory = pgOptions !== undefined
    ? new PrismaPgCtor(poolConfig, pgOptions)
    : new PrismaPgCtor(poolConfig);

  if (!customAdapterName) {
    return factory;
  }

  const wrapped: PostgresDriverAdapter = {
    provider: 'postgres',
    adapterName: customAdapterName,
    async connect(): Promise<PostgresConnectedDriverAdapter> {
      return wrapConnectedAdapter(await factory.connect(), customAdapterName);
    },
  };

  if (factory.connectToShadowDb) {
    wrapped.connectToShadowDb = async (): Promise<PostgresConnectedDriverAdapter> => {
      return wrapConnectedAdapter(await factory.connectToShadowDb!(), customAdapterName);
    };
  }

  return wrapped;
}
