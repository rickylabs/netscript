import { createHash } from 'node:crypto';
import type { Logger } from '@netscript/logger';

/** Maximum number of subject hashes retained in the process-local auth audit LRU cache. */
export const SUBJECT_HASH_CACHE_MAX_ENTRIES = 4096;

const SUBJECT_ENCODER = new TextEncoder();
const subjectHashCache = new Map<string, string>();

/**
 * Returns whether auth audit logging is enabled for the given decision level.
 *
 * Custom logger implementations that omit `isEnabledFor` default to enabled so
 * injected test doubles continue receiving structured auth audit events.
 */
export function isAuthAuditEnabled(
  logger: Logger,
  decision: 'allow' | 'deny',
): boolean {
  const maybeLevelAware = logger as Logger & {
    readonly isEnabledFor?: (level: 'debug' | 'warning') => boolean;
  };
  if (typeof maybeLevelAware.isEnabledFor !== 'function') {
    return true;
  }
  const level = decision === 'allow' ? 'debug' : 'warning';
  return maybeLevelAware.isEnabledFor(level);
}

/**
 * Computes and caches the truncated 16-hex SHA-256 audit subject identifier.
 */
export function hashAuditSubject(subject: string): string {
  const cached = subjectHashCache.get(subject);
  if (cached !== undefined) {
    subjectHashCache.delete(subject);
    subjectHashCache.set(subject, cached);
    return cached;
  }

  const digest = createHash('sha256')
    .update(SUBJECT_ENCODER.encode(subject))
    .digest();
  const hash = digest.subarray(0, 8).toString('hex');

  if (subjectHashCache.size >= SUBJECT_HASH_CACHE_MAX_ENTRIES) {
    const oldestKey = subjectHashCache.keys().next().value;
    if (oldestKey !== undefined) {
      subjectHashCache.delete(oldestKey);
    }
  }
  subjectHashCache.set(subject, hash);
  return hash;
}
