/**
 * Translation of public MySQL connection configuration into `mysql2/promise` pool options.
 */

import type { PoolOptions, SslOptions } from 'mysql2/promise';

import type { MySqlConnectionConfig, MySqlTlsConfig } from './types.ts';

/**
 * Default MySQL pool size when `config.poolSize` is omitted.
 *
 * Matches `mysql2`'s documented `PoolOptions.connectionLimit` default (`10` in
 * `mysql2/lib/pool_config.js` and `typings/mysql/lib/Pool.d.ts`, as well as
 * `@prisma/adapter-mariadb` and `pg-pool`).
 */
export const DEFAULT_MYSQL_POOL_SIZE = 10;

/**
 * Default value for `allowPublicKeyRetrieval` when `config.allowPublicKeyRetrieval` is omitted.
 *
 * Deliberately defaults to `true` (unlike `mysql2` >= 3.26, which defaults to `false`) so
 * unencrypted local and development MySQL 8.4 containers connect without extra configuration.
 *
 * This export is an internal source-level seam and is not re-exported from the package root.
 */
export const DEFAULT_ALLOW_PUBLIC_KEY_RETRIEVAL = true;

function resolveSslOptions(tls: MySqlTlsConfig | undefined): SslOptions | undefined {
  if (!tls || tls.mode === 'disabled') {
    return undefined;
  }

  const ssl: SslOptions = {};

  if (tls.caCerts?.length) {
    ssl.ca = tls.caCerts.join('\n');
  }
  if (tls.rejectUnauthorized !== undefined) {
    ssl.rejectUnauthorized = tls.rejectUnauthorized;
  }
  if (tls.verifyIdentity !== undefined) {
    ssl.verifyIdentity = tls.verifyIdentity;
  }
  if (tls.cert !== undefined) {
    ssl.cert = tls.cert;
  }
  if (tls.key !== undefined) {
    ssl.key = tls.key;
  }
  if (tls.passphrase !== undefined) {
    ssl.passphrase = tls.passphrase;
  }
  if (tls.pfx !== undefined) {
    ssl.pfx = tls.pfx;
  }
  if (tls.crl !== undefined) {
    ssl.crl = tls.crl;
  }
  if (tls.ciphers !== undefined) {
    ssl.ciphers = tls.ciphers;
  }
  if (tls.minVersion !== undefined) {
    ssl.minVersion = tls.minVersion;
  }
  if (tls.maxVersion !== undefined) {
    ssl.maxVersion = tls.maxVersion;
  }

  if (tls.mode === 'required' || tls.mode === 'preferred') {
    if (ssl.rejectUnauthorized === undefined) {
      ssl.rejectUnauthorized = false;
    }
    return ssl;
  }

  if (tls.mode === 'verify_ca') {
    if (ssl.rejectUnauthorized === undefined) {
      ssl.rejectUnauthorized = true;
    }
    return ssl;
  }

  // Legacy 'verify_identity' (or omitted mode): only attach ssl when explicit TLS options exist.
  return Object.keys(ssl).length > 0 ? ssl : undefined;
}

/**
 * Translate the public structured connection config to `mysql2/promise` pool options.
 *
 * This export is an internal source-level test seam and is not re-exported from the package root.
 */
export function toMysql2PoolOptions(config: MySqlConnectionConfig): PoolOptions {
  if (
    config.poolSize !== undefined &&
    (!Number.isInteger(config.poolSize) || config.poolSize < 1)
  ) {
    throw new RangeError(`poolSize must be a positive integer, received ${config.poolSize}`);
  }

  const options: PoolOptions = {
    host: config.hostname,
    port: config.port,
    user: config.username,
    password: config.password,
    database: config.db,
    waitForConnections: true,
    connectionLimit: config.poolSize ?? DEFAULT_MYSQL_POOL_SIZE,
    multipleStatements: true,
    connectTimeout: config.timeout,
    allowPublicKeyRetrieval: config.allowPublicKeyRetrieval ?? DEFAULT_ALLOW_PUBLIC_KEY_RETRIEVAL,
    jsonStrings: true,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
  };

  const ssl = resolveSslOptions(config.tls);
  if (ssl !== undefined) {
    options.ssl = ssl;
  }

  return options;
}
