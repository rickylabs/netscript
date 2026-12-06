/**
 * Translation of public MySQL connection configuration into `mysql2/promise` pool options.
 */

import { Buffer } from 'node:buffer';
import type { AuthPlugin, PoolOptions, SslOptions } from 'mysql2/promise';

import type { MySqlConnectionConfig, MySqlTlsConfig } from './types.ts';

/**
 * Default MySQL pool size when `config.poolSize` is omitted.
 *
 * Matches `mysql2`'s documented `PoolOptions.connectionLimit` default (`10` in
 * `mysql2/lib/pool_config.js` and `typings/mysql/lib/Pool.d.ts`, as well as
 * `@prisma/adapter-mariadb` and `pg-pool`).
 */
export const DEFAULT_MYSQL_POOL_SIZE = 10;

const FAST_AUTH_SUCCESS_BYTE = 3;
const PERFORM_FULL_AUTHENTICATION_BYTE = 4;
const STATE_INITIAL = 0;
const STATE_TOKEN_SENT = 1;
const STATE_FINAL = -1;

const textEncoder = new TextEncoder();

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return new Uint8Array(digest);
}

function xorBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength);
  for (let i = 0; i < a.byteLength; i++) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}

async function calculateCachingSha2Token(
  password: string | undefined,
  scramble: Uint8Array,
): Promise<Uint8Array> {
  if (!password) {
    return new Uint8Array(0);
  }
  const stage1 = await sha256(textEncoder.encode(password));
  const stage2 = await sha256(stage1);
  const combined = new Uint8Array(stage2.byteLength + scramble.byteLength);
  combined.set(stage2, 0);
  combined.set(scramble, stage2.byteLength);
  const stage3 = await sha256(combined);
  return xorBytes(stage1, stage3);
}

function createPublicKeyRetrievalDisallowedError(): Error & { code: string; fatal: boolean } {
  return Object.assign(
    new Error(
      'Public key retrieval is not allowed over an unencrypted connection. ' +
        'Enable TLS or set allowPublicKeyRetrieval: true.',
    ),
    {
      code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED',
      fatal: true,
    },
  );
}

function isSecureMysqlConnection(
  config: { ssl?: unknown; socketPath?: string } | undefined,
): boolean {
  return Boolean(config?.ssl || config?.socketPath);
}

function createNoPublicKeyRetrievalAuthPlugins(): Record<string, AuthPlugin> {
  const cachingSha2Password: AuthPlugin = ({ connection }) => {
    let state = STATE_INITIAL;
    const password = connection.config.password;

    return (data: Buffer): Promise<Buffer> | Buffer | null => {
      if (state === STATE_INITIAL) {
        const scramble = data.subarray(0, 20);
        state = STATE_TOKEN_SENT;
        return calculateCachingSha2Token(password, scramble).then((token) => Buffer.from(token));
      }

      if (state === STATE_TOKEN_SENT) {
        if (data.byteLength === 1 && data[0] === FAST_AUTH_SUCCESS_BYTE) {
          state = STATE_FINAL;
          return null;
        }
        if (data.byteLength === 1 && data[0] === PERFORM_FULL_AUTHENTICATION_BYTE) {
          if (isSecureMysqlConnection(connection.config)) {
            state = STATE_FINAL;
            return Buffer.from(textEncoder.encode(`${password ?? ''}\0`));
          }
          state = STATE_FINAL;
          throw createPublicKeyRetrievalDisallowedError();
        }
        throw new Error(
          'Invalid AuthMoreData packet received by caching_sha2_password plugin in STATE_TOKEN_SENT state.',
        );
      }

      throw new Error(
        `Unexpected data in AuthMoreData packet received by caching_sha2_password plugin in state ${state}`,
      );
    };
  };

  const sha256Password: AuthPlugin = ({ connection }) => {
    let state = STATE_INITIAL;
    const password = connection.config.password;

    return (): Buffer => {
      if (state === STATE_INITIAL) {
        state = STATE_FINAL;
        if (isSecureMysqlConnection(connection.config)) {
          return Buffer.from(textEncoder.encode(`${password ?? ''}\0`));
        }
        throw createPublicKeyRetrievalDisallowedError();
      }
      throw new Error(
        `Unexpected data in AuthMoreData packet received by sha256_password plugin in state ${state}`,
      );
    };
  };

  return {
    caching_sha2_password: cachingSha2Password,
    sha256_password: sha256Password,
  };
}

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
  };

  const ssl = resolveSslOptions(config.tls);
  if (ssl !== undefined) {
    options.ssl = ssl;
  }

  if (config.allowPublicKeyRetrieval === false) {
    options.authPlugins = createNoPublicKeyRetrievalAuthPlugins();
  }

  return options;
}
