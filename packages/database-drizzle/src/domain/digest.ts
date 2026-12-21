/** Normalize newlines identically to the existing plugin migration tool. */
export function normalizeSql(sql: string): string {
  if (typeof sql !== 'string' || !sql.isWellFormed() || sql.includes('\0')) {
    throw new TypeError('Invalid migration text.');
  }
  return sql.replaceAll('\r\n', '\n');
}

/** Lower-case SHA-256 of the normalized UTF-8 migration text. */
export async function migrationDigest(sql: string): Promise<string> {
  const bytes = new TextEncoder().encode(normalizeSql(sql));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function validDigest(digest: string): boolean {
  return typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest);
}
