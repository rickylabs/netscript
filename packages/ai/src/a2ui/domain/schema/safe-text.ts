/**
 * Words the errors of A2UI input, so that they name a place and never repeat a value.
 *
 * A model writes the names in its messages too, and an error can reach the client, a log and the
 * history of a chat. A name therefore appears only when it reads like one.
 *
 * @module
 */

import { isPrototypeKey } from './guards.ts';
import type { A2uiValidationIssue } from './primitives.ts';

const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
/** Keys with a prefix that nothing else has. They count wherever a new word can start. */
const SERVICE_KEY_RE =
  /(?<![A-Za-z0-9_])(?:ghp_[A-Za-z0-9]{20}|gho_[A-Za-z0-9]{20}|github_pat_[A-Za-z0-9_]{20}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10})/;
/**
 * A signed token. The search starts at the first dot and looks back from there. A search that starts
 * at each `eyJ` would read a long text again and again.
 */
const TOKEN_RE =
  /\.(?<=(?<![A-Za-z0-9_])eyJ[A-Za-z0-9_-]{10,}\.)eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10}/;
const SHORT_PREFIX_RE =
  /(?<![\p{L}\p{N}_/\\.@#?&%~+$-])(?:sk-[A-Za-z0-9_-]{16}|[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]{16})/u;
// `/sk-slovakia-travel-guide` is an ordinary path, so a short prefix needs a long key after a mark
// that can stand in a URL.
const LONG_KEY_RE =
  /(?<![A-Za-z0-9_])(?:sk-[A-Za-z0-9_-]{0,64}|[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]{0,64})[A-Za-z0-9]{20}/;
const SECRET_RES = [
  PRIVATE_KEY_RE,
  SERVICE_KEY_RE,
  TOKEN_RE,
  SHORT_PREFIX_RE,
  LONG_KEY_RE,
];
/** A name shows less than a value, so a short prefix is enough after a tag, a `-` or a `/`. */
const SECRET_NAME_RE = /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16}/;

const NAME_RE = /^[@?]?[\p{XID_Start}_][\p{XID_Continue}-]{0,63}$/u;
/** A run of characters that is too long for a name. */
const LONG_NAME_RE = /[\p{XID_Continue}-]{65,}/gu;
const INDEX_RE = /^\d{1,6}$/;

/** Tells whether a text holds a credential of a well-known shape. */
export function looksLikeSecret(text: string): boolean {
  return SECRET_RES.some((pattern) => pattern.test(text));
}

/** Tells whether a text that an error would repeat holds a credential. */
export function namesSecret(text: string): boolean {
  return SECRET_NAME_RE.test(text) || looksLikeSecret(text);
}

/** Returns a name as it is, or `…` when it could be a text or a secret. */
export function safeName(name: string): string {
  return NAME_RE.test(name) && !namesSecret(name) ? name : '…';
}

/** Returns an ID for the field of an error, or `unknown` when no message may carry it. */
export function safeId(id: string, allowsSecrets = false): string {
  return isPrototypeKey(id) || (!allowsSecrets && looksLikeSecret(id)) ? 'unknown' : id;
}

/** Returns a JSON pointer with every segment that is no index and no {@link safeName} as `…`. */
export function safePointer(pointer: string): string {
  return pointer.split('/')
    .map((segment) => segment === '' || INDEX_RE.test(segment) ? segment : safeName(segment))
    .join('/');
}

/** Replaces a text that holds a secret. The code and the position still say what is wrong. */
export function safeMessage(message: string): string {
  return namesSecret(message)
    ? 'The input is not valid. The details hold a text that looks like a secret.'
    : message.replace(LONG_NAME_RE, '…');
}

/** Words the first problem that a wire schema reports, with its place. */
export function describeIssue(issues: readonly A2uiValidationIssue[]): string {
  const [issue] = issues;
  if (!issue) return 'the schema rejects it.';
  const parts = issue.path?.map((part) => typeof part === 'number' ? part : safeName(part));
  const place = `"${parts?.join('.') ?? ''}"`;
  const isKnown = place === '""' || issue.message.includes(place);
  return isKnown ? issue.message : `${issue.message} It is at ${place}.`;
}
