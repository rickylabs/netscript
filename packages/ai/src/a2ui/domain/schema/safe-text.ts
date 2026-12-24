/**
 * Words the errors of A2UI input, so that they name a place and never repeat a value.
 *
 * A model writes the names in its messages too, and an error can reach the client, a log and the
 * history of a chat. A name therefore appears only when it reads like one.
 *
 * @module
 */

import type { A2uiValidationIssue } from './primitives.ts';

const SECRET_RE =
  /(?:^|[\s=:,"'({\[])(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
// `/sk-slovakia-travel-guide` is an ordinary path, so `sk-` counts there only with a long key.
const SECRET_IN_PATH_RE =
  /\/(?:sk-[A-Za-z0-9_-]{0,64}[A-Za-z0-9]{20}|ghp_[A-Za-z0-9]{20}|gho_[A-Za-z0-9]{20}|github_pat_[A-Za-z0-9_]{20}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10})/;

const NAME_RE = /^[@?]?[\p{XID_Start}_][\p{XID_Continue}-]{0,63}$/u;
/** A run of characters that is too long for a name. */
const LONG_NAME_RE = /[\p{XID_Continue}-]{65,}/gu;
const INDEX_RE = /^\d{1,6}$/;

/** Tells whether a text holds a credential of a well-known shape. */
export function looksLikeSecret(text: string): boolean {
  return SECRET_RE.test(text) || SECRET_IN_PATH_RE.test(text);
}

/** Returns a name as it is, or `…` when it could be a text or a secret. */
export function safeName(name: string): string {
  return NAME_RE.test(name) && !looksLikeSecret(name.replace(/^[@?]/, '')) ? name : '…';
}

/** Returns a JSON pointer with every segment that is no index and no {@link safeName} as `…`. */
export function safePointer(pointer: string): string {
  return pointer.split('/')
    .map((segment) => segment === '' || INDEX_RE.test(segment) ? segment : safeName(segment))
    .join('/');
}

/** Replaces a text that holds a secret. The code and the position still say what is wrong. */
export function safeMessage(message: string): string {
  // A tag such as `<ui-text>`, or a mark such as `@`, would hide the start of a name.
  return looksLikeSecret(message.replace(/<\/?(?:ui-)?|[/@?$]/g, ' '))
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
