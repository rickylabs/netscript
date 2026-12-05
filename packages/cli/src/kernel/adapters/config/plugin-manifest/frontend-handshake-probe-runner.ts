/**
 * Probe runner imported by the generated probe entry module, ahead of the frontend module.
 *
 * Module evaluation order matters: this module has no top-level await, so it evaluates completely
 * (reading the per-run nonce from stdin and closing stdin) before the frontend module's code runs.
 * Plugin code therefore cannot read the nonce, so it cannot forge the result line, and anything it
 * writes to stdout stays separate from the framed result.
 *
 * @module
 */

import { deriveFrontendHandshakes } from '../../../application/plugin/frontend-handshake-derivation.ts';

const RESULT_PREFIX = 'NETSCRIPT_FRONTEND_HANDSHAKE=';
const RESULT_SCHEMA_VERSION = 2;
const NONCE_PATTERN = /^[0-9a-f]{32}$/;
const NONCE_LIMIT = 128;

const nonce = readNonce();

/** Derive the frontend module's handshakes, write the framed result, and exit. */
export function reportFrontendHandshakes(moduleNamespace: unknown): void {
  if (!NONCE_PATTERN.test(nonce)) Deno.exit(70);
  const derived = deriveFrontendHandshakes(moduleNamespace);
  const payload = derived.ok
    ? { status: 'derived', handshakes: derived.handshakes, rejected: derived.rejected }
    : { status: 'failed', message: derived.message };
  writeAll(
    `\n${RESULT_PREFIX}${nonce}=${
      JSON.stringify({ schemaVersion: RESULT_SCHEMA_VERSION, ...payload })
    }\n`,
  );
  Deno.exit(derived.ok ? 0 : 72);
}

function readNonce(): string {
  const buffer = new Uint8Array(NONCE_LIMIT);
  let length = 0;
  try {
    while (length < NONCE_LIMIT) {
      const read = Deno.stdin.readSync(buffer.subarray(length));
      if (read === null) break;
      length += read;
      if (buffer.subarray(0, length).includes(10)) break;
    }
  } finally {
    try {
      Deno.stdin.close();
    } catch {
      // Already closed.
    }
  }
  return new TextDecoder().decode(buffer.subarray(0, length)).trim();
}

function writeAll(text: string): void {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  while (offset < bytes.length) offset += Deno.stdout.writeSync(bytes.subarray(offset));
}
