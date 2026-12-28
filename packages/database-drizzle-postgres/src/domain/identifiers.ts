import { DbError } from '@netscript/database/contracts';

const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
const OPERATION_PATTERN = /^[a-z][a-z0-9_.-]{0,95}$/;
const VERSION_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/;
const TARGET_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/;

/** Validate a PostgreSQL unquoted lowercase identifier. */
export function pgIdentifier(value: string, label = 'identifier'): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw new TypeError(`Invalid PostgreSQL ${label}.`);
  }
  return value;
}

/** Validate a logical target identifier (allows hyphens and mixed case). */
export function targetIdentifier(value: string): string {
  if (typeof value !== 'string' || !TARGET_PATTERN.test(value)) {
    throw new TypeError('Invalid PostgreSQL target identifier.');
  }
  return value;
}

/** Validate a dotted operation identifier for audited system capabilities. */
export function operationIdentifier(value: string): string {
  if (typeof value !== 'string' || !OPERATION_PATTERN.test(value)) {
    throw new TypeError('Invalid system operation identifier.');
  }
  return value;
}

/** Validate a PostgreSQL extension version token. */
export function extensionVersion(value: string): string {
  if (typeof value !== 'string' || !VERSION_PATTERN.test(value)) {
    throw new TypeError('Invalid PostgreSQL extension version.');
  }
  return value;
}

/** Quote a validated PostgreSQL identifier safely. */
export function quoteIdent(value: string, label = 'identifier'): string {
  const safe = pgIdentifier(value, label);
  return `"${safe.replaceAll('"', '""')}"`;
}

const encoder = new TextEncoder();

/** Validate the name of a table, view, index or column as the database has it: 1 to 63 bytes. */
export function physicalName(value: string, label = 'name'): string {
  const size = typeof value === 'string' ? encoder.encode(value).length : 0;
  if (size === 0 || size > 63 || value.includes('\0')) {
    throw new TypeError(`Invalid PostgreSQL ${label}.`);
  }
  return value;
}

/** Quote the name of a table, view, index or column as the database has it. */
export function quotePhysicalName(value: string, label = 'name'): string {
  return `"${physicalName(value, label).replaceAll('"', '""')}"`;
}

/** Quote a validated non-NUL SQL single-quoted string literal safely. */
export function quoteLiteral(value: string): string {
  if (typeof value !== 'string' || value.includes('\0')) {
    throw new TypeError('Invalid PostgreSQL string literal.');
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** Validate a non-empty actor or tenant token containing no NUL byte. */
export function requireNonEmptyToken(
  value: unknown,
  code: 'db.rls.denied' | 'db.policy.denied',
  target?: string,
): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new DbError(code, target ? { target } : undefined);
  }
  return value;
}

/** Derive a deterministic pair of signed 32-bit advisory lock keys from target name. */
export async function advisoryLockKeys(target: string): Promise<readonly [number, number]> {
  const data = new TextEncoder().encode(`netscript:migration:${targetIdentifier(target)}`);
  const digest = new DataView(await crypto.subtle.digest('SHA-256', data));
  return [digest.getInt32(0, false), digest.getInt32(4, false)] as const;
}

/** Compute lowercase hex SHA-256 over UTF-8 text. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
