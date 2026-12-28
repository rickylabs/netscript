const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
const NAMESPACE_PATTERN = /^[a-z][a-z0-9_]{0,60}__$/;
const TARGET_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/;

/** Validate an unquoted lowercase SQLite identifier. */
export function sqliteIdentifier(value: string, label = 'identifier'): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw new TypeError(`Invalid SQLite ${label}.`);
  }
  return value;
}

/** Validate a prefixed SQLite space namespace (`<space>__`). */
export function sqliteNamespace(value: string): string {
  if (typeof value !== 'string' || !NAMESPACE_PATTERN.test(value)) {
    throw new TypeError('Invalid SQLite space namespace.');
  }
  return value;
}

/** Validate a logical target identifier. */
export function targetIdentifier(value: string): string {
  if (typeof value !== 'string' || !TARGET_PATTERN.test(value)) {
    throw new TypeError('Invalid SQLite target identifier.');
  }
  return value;
}

/** Quote a validated SQLite identifier safely with double quotes. */
export function quoteIdent(value: string, label = 'identifier'): string {
  const safe = sqliteIdentifier(value, label);
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Compute lowercase hex SHA-256 over UTF-8 text. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
