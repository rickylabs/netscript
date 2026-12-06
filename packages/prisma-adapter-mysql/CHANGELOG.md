# Changelog

## Unreleased

- Forward `allowPublicKeyRetrieval` explicitly to `mysql2` >= 3.26 (`config.allowPublicKeyRetrieval
  ?? true`) and map `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` to an actionable error message.
  **Security warning:** On an unencrypted connection, the RSA public key is fetched from the server,
  so a man-in-the-middle on the network path can substitute its own key and capture the password.
  The adapter defaults to `true` so unencrypted local and development databases (such as a
  scaffolded Aspire MySQL container) connect without extra configuration; this deliberately differs
  from `mysql2` >= 3.26, whose own default is `false`. In production, use certificate-verifying TLS
  (`tls.mode: 'verify_ca'`, `tls.mode: 'verify_identity'` with `caCerts`/`verifyIdentity: true`, or
  `rejectUnauthorized: true`, since `required`/`preferred` default `rejectUnauthorized: false`),
  where public-key retrieval is never used, or set `allowPublicKeyRetrieval: false` (also
  `?allowPublicKeyRetrieval=false` / `<PREFIX>_ALLOW_PUBLIC_KEY_RETRIEVAL=false`).
- Forward non-CA TLS options (`mode: 'required' | 'preferred' | 'verify_ca'`, `rejectUnauthorized`,
  `verifyIdentity`, `cert`, `key`, `passphrase`, `pfx`, `crl`, `ciphers`, `minVersion`,
  `maxVersion`) to `mysql2` `ssl` while preserving legacy `verify_identity` and `disabled` behavior.
  `preferred` behaves like `required` and errors when the server lacks TLS rather than falling back
  to plaintext.
- Default `poolSize` to `10` (matching `mysql2`'s documented `PoolOptions.connectionLimit` default).
- Execute result-returning queries (including `WITH [RECURSIVE] ... SELECT` CTEs and executable
  comments `/*!40101 SELECT ... */`) with `rowsAsArray: true` and real `[rows, fields]` metadata;
  enable `jsonStrings: true`, `timezone: 'Z'`, `supportBigNumbers: true`, and
  `bigNumberStrings: true` so Prisma raw JSON serialization, large `BIGINT` values, and UTC
  `DATE`/`DATETIME` values stay accurate across host timezones.
- Route transaction control statements (`BEGIN`, `START TRANSACTION`, `COMMIT`, `ROLLBACK`,
  `SET TRANSACTION`, `SAVEPOINT`, `RELEASE SAVEPOINT`) through the text protocol to avoid
  `ER_UNSUPPORTED_PS` on MySQL 8.4.
