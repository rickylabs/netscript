/**
 * In-memory {@linkcode EmailAddressVerificationStorePort} for unit tests (`@netscript/email/testing`, `#2916`).
 *
 * @module
 */

import type {
  EmailAddressVerificationStorePort,
  PendingEmailAddressVerification,
} from '../verification/mod.ts';

/** Create an in-memory {@linkcode EmailAddressVerificationStorePort} for testing with `createCapturingEmailTransport`. */
export function createInMemoryEmailAddressVerificationStore(): EmailAddressVerificationStorePort {
  const pending = new Map<string, PendingEmailAddressVerification>();
  const issueLog = new Map<string, number[]>();
  const keyOf = (tenantKey: string, principalId: string): string => `${tenantKey}\0${principalId}`;

  return {
    putPending: (record) => {
      pending.set(keyOf(record.tenantKey, record.principalId), record);
      return Promise.resolve();
    },
    getPending: (tenantKey, principalId) => {
      return Promise.resolve(pending.get(keyOf(tenantKey, principalId)));
    },
    updatePendingAttempts: (tenantKey, principalId, attemptsRemaining) => {
      const k = keyOf(tenantKey, principalId);
      const cur = pending.get(k);
      if (cur) {
        pending.set(k, { ...cur, attemptsRemaining });
      }
      return Promise.resolve();
    },
    deletePending: (tenantKey, principalId) => {
      pending.delete(keyOf(tenantKey, principalId));
      return Promise.resolve();
    },
    recordAndCountIssue: ({ tenantKey, principalId, now, windowMs }) => {
      const k = keyOf(tenantKey, principalId);
      const nowMs = now.epochMilliseconds;
      const cutoff = nowMs - windowMs;
      const prev = (issueLog.get(k) ?? []).filter((t) => t > cutoff);
      prev.push(nowMs);
      issueLog.set(k, prev);
      return Promise.resolve(prev.length);
    },
  };
}
