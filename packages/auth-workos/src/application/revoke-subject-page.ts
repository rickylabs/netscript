import type {
  WorkosRevocationClient,
  WorkosRevocationDelivery,
  WorkosRevocationStore,
} from '../ports/revocation-store.ts';
import { isWorkosNotFoundError, isWorkosSessionAlreadyEndedError } from '../workos-errors.ts';

/**
 * Execute one upstream page, persist its tombstones, then checkpoint the durable job.
 *
 * At most `pageSize` sequential revocations and one list call per delivery. Throws on upstream
 * failure so the worker supervisor can retry; a crash replays the page safely. Sessions created
 * beyond the logout cutoff plus the allowed clock skew are preserved; foreign subjects fail closed.
 * A 404 from `listSessions` (deleted WorkOS user) completes as an empty final page, and a single
 * failing `revokeSession` does not block remaining sessions on the same page.
 */
export async function revokeWorkosSubjectPage(
  store: WorkosRevocationStore,
  workos: WorkosRevocationClient,
  delivery: WorkosRevocationDelivery,
  signal: AbortSignal,
  pageSize = 50,
): Promise<void> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new RangeError('WorkOS pageSize must be an integer from 1 to 100.');
  }
  const clockSkewMs = store.clockSkewMs;
  if (!Number.isSafeInteger(clockSkewMs) || clockSkewMs < 0) {
    throw new RangeError('WorkOS clock skew must be nonnegative milliseconds.');
  }
  signal.throwIfAborted();
  const { job } = delivery;
  if (job.tombstoneAfter !== undefined) {
    await store.checkpoint(delivery);
    return;
  }

  let page: Awaited<ReturnType<WorkosRevocationClient['userManagement']['listSessions']>>;
  try {
    page = await workos.userManagement.listSessions(job.subject, {
      limit: pageSize,
      after: job.after,
      order: 'asc',
    });
  } catch (error) {
    if (isWorkosNotFoundError(error)) {
      signal.throwIfAborted();
      await store.checkpoint(delivery, undefined);
      return;
    }
    throw error;
  }

  signal.throwIfAborted();
  if (page.data.length > pageSize) throw new Error('WorkOS exceeded the bounded page size.');
  const after = page.listMetadata.after ?? undefined;
  if (after && after === job.after) throw new Error('WorkOS pagination cursor did not advance.');

  const cutoffMs = Date.parse(job.revokedAt) + clockSkewMs;
  let firstRevokeError: unknown;
  let hasRevokeError = false;

  for (const session of page.data) {
    signal.throwIfAborted();
    if (session.userId !== job.subject) {
      throw new Error('WorkOS returned a foreign subject session.');
    }
    const createdAt = parseSessionCreatedAt(session.createdAt);
    if (!Number.isFinite(createdAt)) {
      throw new Error('WorkOS returned an invalid session creation time.');
    }
    if (createdAt > cutoffMs) continue;

    await store.revokeSession(job.subject, session.id, job.id);
    signal.throwIfAborted();

    if (session.status !== undefined && session.status !== 'active') {
      await store.confirmSessionRevoked(job.subject, session.id, job.id);
      continue;
    }

    try {
      await workos.userManagement.revokeSession({ sessionId: session.id });
      await store.confirmSessionRevoked(job.subject, session.id, job.id);
    } catch (error) {
      if (isWorkosSessionAlreadyEndedError(error)) {
        await store.confirmSessionRevoked(job.subject, session.id, job.id);
        continue;
      }
      if (!hasRevokeError) {
        hasRevokeError = true;
        firstRevokeError = error;
      }
    }
  }

  if (hasRevokeError) {
    throw firstRevokeError;
  }

  signal.throwIfAborted();
  await store.checkpoint(delivery, after ? { ...job, after, attempt: 0 } : undefined);
}

function parseSessionCreatedAt(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}
