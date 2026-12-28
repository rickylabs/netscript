/** Relay recovery SQL bound to one outbox table name. */
export type PostgresRelayStatements = Readonly<{
  nextDue: string;
  claimDue: string;
  claimPending: string;
  settle: string;
  settlePending: string;
}>;

/** Build the recovery statements once per store. `outbox` is a checked, quoted table name. */
export function postgresRelayStatements(outbox: string): PostgresRelayStatements {
  return Object.freeze({
    nextDue: nextDue(outbox),
    claimDue: claimDue(outbox),
    claimPending: claimPending(outbox),
    settle: settle(outbox),
    settlePending: settlePending(outbox),
  });
}

// Both minima match partial expression indexes. Policy extremes detect incompatible work
// without scanning all pending callbacks for the common, single-policy case.
const nextDue = (outbox: string): string => `
WITH due AS (
 SELECT
 (SELECT greatest(available_at, claim_until) FROM ${outbox}
  WHERE published_at IS NULL AND terminal_at IS NULL AND parked_at IS NULL
  ORDER BY greatest(available_at, claim_until), id LIMIT 1) AS delivery,
 (SELECT greatest(notification_at, claim_until) FROM ${outbox}
  WHERE terminal_policy IS NOT NULL AND terminal_policy=$1
  ORDER BY greatest(notification_at, claim_until), id LIMIT 1) AS pending,
 (SELECT min(terminal_policy) FROM ${outbox} WHERE terminal_policy IS NOT NULL) AS lo,
 (SELECT max(terminal_policy) FROM ${outbox} WHERE terminal_policy IS NOT NULL) AS hi
)
SELECT CASE WHEN delivery IS NOT NULL THEN greatest(0, ceil(extract(epoch FROM
 (delivery - statement_timestamp())) * 1000))::double precision END AS "deliveryInMs",
 CASE WHEN pending IS NOT NULL THEN greatest(0, ceil(extract(epoch FROM
 (pending - statement_timestamp())) * 1000))::double precision END AS "pendingInMs",
 lo IS NULL OR (lo IS NOT DISTINCT FROM $1 AND hi IS NOT DISTINCT FROM $1) AS compatible,
 EXISTS (SELECT FROM pg_constraint WHERE conrelid='${outbox}'::regclass
  AND conname='command_outbox_recovery_v1' AND convalidated) AS migrated
FROM due`;

// Project UTC explicitly. The generated adapter normalizes timezone offsets on raw timestamps.
// Both claims bind the requested lease at $3. If the clock steps backwards before
// RETURNING, cap only the worker's budget. The stored expiry still fences settlement.
const fields = `m.id, m.execution_id AS "executionId", m.command_name AS "commandName",
 m.command_version AS "commandVersion", m.destination, m.topic, m.payload_json AS "payloadJson",
 m.dedupe_key AS "dedupeKey", m.correlation_id AS "correlationId", m.traceparent, m.tracestate,
 m.attempt_count AS "attemptCount", m.failure_count AS "failureCount",
 m.claim_token AS "claimToken", m.claim_until AT TIME ZONE 'UTC' AS "claimUntil",
 least($3::int, greatest(0, floor(extract(epoch FROM
   (m.claim_until - clock_timestamp())) * 1000)))::int AS "remainingMs"`;

const claimDue = (outbox: string): string => `
WITH due AS (
 SELECT id, claim_until IS NOT NULL AS interrupted,
  claim_until IS NOT NULL AND recovery_count >= $4 AS park
 FROM ${outbox}
 WHERE published_at IS NULL AND terminal_at IS NULL AND parked_at IS NULL
 AND greatest(available_at, claim_until) <= statement_timestamp()
 ORDER BY greatest(available_at, claim_until), id LIMIT $1 FOR UPDATE SKIP LOCKED
)
UPDATE ${outbox} m
SET recovery_count = recovery_count + due.interrupted::int,
 parked_at = CASE WHEN due.park THEN clock_timestamp() END,
 attempt_count = attempt_count + (NOT due.park)::int,
 claim_token = CASE WHEN NOT due.park THEN $2 END,
 claim_until = CASE WHEN NOT due.park THEN clock_timestamp() + $3::int * interval '1 ms' END
FROM due WHERE m.id=due.id
RETURNING ${fields}, due.park`;

const claimPending = (outbox: string): string => `
WITH due AS (
 SELECT id, claim_until IS NOT NULL AS interrupted FROM ${outbox}
 WHERE terminal_policy IS NOT NULL AND terminal_policy=$4
 AND terminal_at IS NOT NULL AND published_at IS NULL AND parked_at IS NULL
 AND greatest(notification_at, claim_until) <= statement_timestamp()
 ORDER BY greatest(notification_at, claim_until), id LIMIT $1 FOR UPDATE SKIP LOCKED
)
UPDATE ${outbox} m
SET notification_attempts = notification_attempts + 1, claim_token=$2,
 claim_until = clock_timestamp() + $3::int * interval '1 ms'
FROM due WHERE m.id=due.id
RETURNING ${fields}, m.last_failure AS failure, due.interrupted AS "replacedExpired",
 m.notification_attempts AS "notificationAttempts"`;

// Lock before testing live expiry. A delayed statement, stale generation or competing
// settlement may omit individual IDs. No application timestamp can extend a lease.
const settle = (outbox: string): string => `
WITH locked AS MATERIALIZED (
 SELECT s.*, s.result='failed' AND (s.delay IS NULL OR m.failure_count+1 >= $2) AS terminal
 FROM jsonb_to_recordset(($1::text)::jsonb) AS s(id text, token text, expiry timestamptz,
  result text, failure text, delay int, acceptance text, accepted timestamptz)
 JOIN ${outbox} m ON m.id=s.id AND m.claim_token=s.token AND m.claim_until=s.expiry
 WHERE m.published_at IS NULL AND m.terminal_at IS NULL AND m.parked_at IS NULL
 ORDER BY m.id FOR UPDATE OF m SKIP LOCKED
)
UPDATE ${outbox} m
SET claim_token=NULL, claim_until=NULL,
 published_at=CASE WHEN s.result='published' THEN clock_timestamp() END,
 acceptance_identity=s.acceptance, accepted_at=s.accepted,
 failure_count=m.failure_count + (s.result='failed')::int,
 last_failure=coalesce(s.failure, m.last_failure),
 available_at=CASE WHEN s.result='failed' AND NOT s.terminal
  THEN clock_timestamp() + s.delay * interval '1 ms' ELSE m.available_at END,
 terminal_at=CASE WHEN s.terminal THEN clock_timestamp() END,
 terminal_policy=CASE WHEN s.terminal THEN $3::text END,
 notification_at=CASE WHEN s.terminal AND $3::text IS NOT NULL THEN clock_timestamp() END
FROM locked s WHERE m.id=s.id AND m.claim_token=s.token AND m.claim_until=s.expiry
 AND m.claim_until > clock_timestamp()
RETURNING m.id`;

// $5 returns only this provisional notification attempt. Keep the due instant and
// previous attempts (including expired leases) intact under the same live fence.
const settlePending = (outbox: string): string => `
WITH locked AS MATERIALIZED (
 SELECT id FROM ${outbox} WHERE id=$1 AND claim_token=$2 AND claim_until=$3::timestamptz
 AND terminal_policy IS NOT NULL AND terminal_at IS NOT NULL
 AND published_at IS NULL AND parked_at IS NULL FOR UPDATE SKIP LOCKED
)
UPDATE ${outbox} m
SET claim_token=NULL, claim_until=NULL,
 notification_attempts=m.notification_attempts - ($5::boolean)::int,
 terminal_policy=CASE WHEN $5::boolean OR $4::int IS NOT NULL THEN m.terminal_policy END,
 notification_at=CASE WHEN $5::boolean THEN m.notification_at
  ELSE clock_timestamp() + $4::int * interval '1 ms' END
FROM locked WHERE m.id=locked.id AND m.claim_token=$2 AND m.claim_until=$3::timestamptz
 AND m.claim_until > clock_timestamp()`;
