/**
 * Type definitions for the MySQL adapter.
 */

/**
 * TLS configuration options for MySQL connections.
 */
export interface MySqlTlsConfig {
  /**
   * TLS mode selector.
   *
   * - `'disabled'`: plaintext TCP; all other TLS fields are ignored and `ssl` is left unset.
   * - `'required'` / `'preferred'`: request TLS encryption. `'preferred'` behaves like `'required'`
   *   and errors if the server does not support TLS rather than falling back to plaintext. Defaults
   *   `rejectUnauthorized` to `false` when omitted so self-signed certificates (such as stock
   *   MySQL 8.4) connect without custom CA files; pass `rejectUnauthorized: true` to enforce
   *   trust-store verification.
   * - `'verify_ca'`: request TLS encryption and verify the server certificate against `caCerts` or
   *   the system trust store (`rejectUnauthorized: true` unless overridden).
   * - `'verify_identity'`: deprecated legacy selector retained for backward compatibility. Without
   *   `caCerts` or other TLS fields, `ssl` is left unset and the connection is plaintext. With
   *   only `caCerts`, only the joined `ssl.ca` value is forwarded; explicit non-CA TLS fields
   *   (such as `rejectUnauthorized`, `verifyIdentity`, `cert`, `key`, `minVersion`, `maxVersion`,
   *   `ciphers`, `crl`, `pfx`, or `passphrase`) are forwarded into `ssl`.
   */
  mode?: 'disabled' | 'preferred' | 'required' | 'verify_ca' | 'verify_identity';
  /** PEM-encoded CA certificate(s) to trust (`ssl.ca`). */
  caCerts?: string[];
  /** Whether to reject servers whose certificate cannot be verified (`ssl.rejectUnauthorized`). */
  rejectUnauthorized?: boolean;
  /** Whether to verify the server hostname against the server certificate (`ssl.verifyIdentity`). */
  verifyIdentity?: boolean;
  /** PEM-encoded client certificate(s) (`ssl.cert`). */
  cert?: string | string[];
  /** PEM-encoded client private key(s) (`ssl.key`). */
  key?: string | string[];
  /** Passphrase for an encrypted private key or PFX bundle (`ssl.passphrase`). */
  passphrase?: string;
  /** PFX or PKCS#12 encoded private key, certificate, and CA bundle (`ssl.pfx`). */
  pfx?: string;
  /** PEM-encoded certificate revocation list(s) (`ssl.crl`). */
  crl?: string | string[];
  /** OpenSSL cipher suite specification (`ssl.ciphers`). */
  ciphers?: string;
  /** Minimum TLS protocol version, e.g. `'TLSv1.2'` (`ssl.minVersion`). */
  minVersion?: string;
  /** Maximum TLS protocol version, e.g. `'TLSv1.3'` (`ssl.maxVersion`). */
  maxVersion?: string;
}

/**
 * MySQL connection configuration options.
 */
export interface MySqlConnectionConfig {
  /** MySQL server hostname */
  hostname?: string;
  /** MySQL server port (default: 3306) */
  port?: number;
  /** Database username */
  username?: string;
  /** Database password */
  password?: string;
  /** Database name */
  db?: string;
  /**
   * Connection pool size.
   *
   * Defaults to `10`, matching mysql2's documented `PoolOptions.connectionLimit` default
   * (`mysql2/lib/pool_config.js` and `typings/mysql/lib/Pool.d.ts`).
   */
  poolSize?: number;
  /** Connection timeout in milliseconds */
  timeout?: number;
  /**
   * Whether `caching_sha2_password` and `sha256_password` authentication may retrieve the
   * server's RSA public key over an unencrypted TCP connection.
   *
   * **Security warning:** On an unencrypted connection, the RSA public key is fetched from the
   * server, so a man-in-the-middle on the network path can substitute its own key and capture the
   * password. The adapter defaults to `true` so unencrypted local and development databases (such
   * as a scaffolded Aspire MySQL container) connect without extra configuration; this deliberately
   * differs from `mysql2` >= 3.26, whose own default is `false`.
   *
   * In production, use certificate-verifying TLS — `tls: { mode: 'verify_ca' }`,
   * `tls: { mode: 'verify_identity', caCerts, verifyIdentity: true }`, or `rejectUnauthorized: true`
   * (note that `required`/`preferred` default `rejectUnauthorized: false`, which encrypts traffic
   * without authenticating the server certificate) — where public-key retrieval is never used, or
   * set `allowPublicKeyRetrieval: false` (also supported via `?allowPublicKeyRetrieval=false` or
   * `<PREFIX>_ALLOW_PUBLIC_KEY_RETRIEVAL=false`).
   */
  allowPublicKeyRetrieval?: boolean;
  /** TLS configuration */
  tls?: MySqlTlsConfig;
}

/**
 * Adapter options for PrismaMySql.
 */
export interface PrismaMySqlOptions {
  /** Database schema name */
  database?: string;
  /**
   * Observes driver errors that `isConnectionError` classifies as connection failures: fatal
   * handshake/transport errors, server-capacity errors 1040/1203, and the adapter's closed set of
   * transport/pool codes. Authentication, access, and missing-database errors 1045/1044/1049 fire
   * only when driver-fatal; callback failure is contained and never replaces the primary error.
   */
  onConnectionError?: (err: Error) => void;
}

/**
 * Capabilities of the connected MySQL server.
 */
export interface MySqlCapabilities {
  /** Whether the server supports relation joins (MySQL 8.0.13+) */
  supportsRelationJoins: boolean;
}
