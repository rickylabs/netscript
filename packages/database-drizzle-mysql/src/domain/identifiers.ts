const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
const NAMESPACE_PATTERN = /^[a-z][a-z0-9_]{0,60}__$/;
const TARGET_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/;

/** Validate an unquoted lowercase MySQL identifier. */
export function mysqlIdentifier(value: string, label = 'identifier'): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw new TypeError(`Invalid MySQL ${label}.`);
  }
  return value;
}

/** Validate a prefixed MySQL space namespace (`<space>__`). */
export function mysqlNamespace(value: string): string {
  if (typeof value !== 'string' || !NAMESPACE_PATTERN.test(value)) {
    throw new TypeError('Invalid MySQL space namespace.');
  }
  return value;
}

/** Validate a logical target identifier. */
export function targetIdentifier(value: string): string {
  if (typeof value !== 'string' || !TARGET_PATTERN.test(value)) {
    throw new TypeError('Invalid MySQL target identifier.');
  }
  return value;
}

/** Quote a validated MySQL identifier safely with backticks. */
export function quoteIdent(value: string, label = 'identifier'): string {
  const safe = mysqlIdentifier(value, label);
  return `\`${safe.replaceAll('`', '``')}\``;
}

/** Compute lowercase hex SHA-256 over UTF-8 text. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Derive a deterministic MySQL `GET_LOCK` name (`<= 64` chars) for one target. */
export async function mysqlLockName(target: string): Promise<string> {
  const hash = await sha256Hex(`netscript:mysql:migration:${targetIdentifier(target)}`);
  return `ns_mig_${hash.slice(0, 48)}`;
}
