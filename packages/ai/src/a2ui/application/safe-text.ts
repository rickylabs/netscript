/**
 * Words the errors of a block, so that they name a place and never repeat a value.
 *
 * A model writes the names in a block too, and an error can reach the client, a log and the history
 * of a chat. A name therefore appears only when it reads like one.
 *
 * @module
 */

import type { A2uiValidationIssue } from '../domain/schema/primitives.ts';
import { looksLikeSecret } from '../domain/security.ts';

const NAME_RE = /^[@?]?[\p{XID_Start}_][\p{XID_Continue}-]{0,63}$/u;

/** Returns a name as it is, or `…` when it could be a text or a secret. */
export function safeName(name: string): string {
  return NAME_RE.test(name) && !looksLikeSecret(name) ? name : '…';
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
