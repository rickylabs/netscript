const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
const TARGET_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/;

/** Validate an unquoted lowercase SQL Server identifier or schema name. */
export function mssqlIdentifier(value: string, label = 'identifier'): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw new TypeError(`Invalid SQL Server ${label}.`);
  }
  return value;
}

/** Validate a logical target identifier. */
export function targetIdentifier(value: string): string {
  if (typeof value !== 'string' || !TARGET_PATTERN.test(value)) {
    throw new TypeError('Invalid SQL Server target identifier.');
  }
  return value;
}

/** Quote a validated SQL Server identifier safely with brackets. */
export function quoteIdent(value: string, label = 'identifier'): string {
  const safe = mssqlIdentifier(value, label);
  return `[${safe.replaceAll(']', ']]')}]`;
}

/** Compute lowercase hex SHA-256 over UTF-8 text. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Derive a deterministic `sp_getapplock` resource name for one target. */
export async function mssqlLockResource(target: string): Promise<string> {
  const hash = await sha256Hex(`netscript:mssql:migration:${targetIdentifier(target)}`);
  return `ns_mig_${hash.slice(0, 48)}`;
}
