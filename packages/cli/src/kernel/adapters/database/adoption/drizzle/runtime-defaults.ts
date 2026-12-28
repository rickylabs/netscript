/**
 * @module kernel/adapters/database/adoption/drizzle/runtime-defaults
 *
 * ID functions for the generated `schema.ts`. Prisma Client made these values in the application and
 * the column has no default in the database, so the generated schema makes them in the application too.
 */

const RANDOM_TEXT = `/** Random characters of an alphabet. */
function randomText(length: number, alphabet: string): string {
  // Bytes above the last full multiple of the alphabet would favor its first characters.
  const limit = 256 - (256 % alphabet.length);
  let text = '';
  while (text.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && text.length < length) text += alphabet[byte % alphabet.length];
    }
  }
  return text;
}`;

/** Functions by the name that Prisma uses, with the code that each one needs. */
export const RUNTIME_DEFAULTS = {
  cuid: {
    symbol: 'cuid',
    code: [
      RANDOM_TEXT,
      `/** Sortable ID of 25 characters that starts with \`c\`. */
function cuid(): string {
  return 'c' + Date.now().toString(36) + randomText(16, '0123456789abcdefghijklmnopqrstuvwxyz');
}`,
    ],
  },
  cuid2: {
    symbol: 'cuid2',
    code: [
      RANDOM_TEXT,
      `/** Random ID of 24 characters that starts with a letter. */
function cuid2(): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  return randomText(1, letters) + randomText(23, letters + '0123456789');
}`,
    ],
  },
  nanoid: {
    symbol: 'nanoid',
    code: [
      RANDOM_TEXT,
      `/** Random ID that is safe in a URL. */
function nanoid(length = 21): string {
  return randomText(
    length,
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-',
  );
}`,
    ],
  },
  ulid: {
    symbol: 'ulid',
    code: [
      RANDOM_TEXT,
      `/** Sortable ID of 26 characters. */
function ulid(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let time = '';
  for (let rest = Date.now(); time.length < 10; rest = Math.floor(rest / 32)) {
    time = alphabet[rest % 32] + time;
  }
  return time + randomText(16, alphabet);
}`,
    ],
  },
  uuid7: {
    symbol: 'uuid7',
    code: [
      `/** Sortable UUID of version 7. */
function uuid7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let time = Date.now();
  for (let index = 5; index >= 0; index--) {
    bytes[index] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}`,
    ],
  },
} as const satisfies Record<string, { readonly symbol: string; readonly code: readonly string[] }>;

/** ID function that Prisma Client provides. */
export type RuntimeDefault = keyof typeof RUNTIME_DEFAULTS;
