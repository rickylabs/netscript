/**
 * PostgreSQL schema DDL, identifier validation, and structural client adapters for
 * `@netscript/plugin-notifications-core/postgres` (`#2902`).
 *
 * Compatible with `@netscript/database/pg-fast` (`PgFastSqlClient`), Prisma interactive
 * transactions (`$queryRawUnsafe`), and `pg` (`Pool` / `PoolClient`) with zero npm runtime
 * dependency leakage.
 *
 * @module
 */

/** Primitive/binary SQL parameter scalar accepted by {@linkcode NotificationsSqlClient}. */
export type NotificationsSqlParameter =
  | string
  | number
  | boolean
  | bigint
  | Date
  | Uint8Array
  | null;

/** Row object returned by {@linkcode NotificationsSqlClient.query}. */
export type NotificationsSqlRow = Readonly<Record<string, unknown>>;

/**
 * Minimal structural PostgreSQL SQL client port consumed by
 * {@linkcode createPostgresNotificationStores}.
 *
 * Omit `begin` when wrapping an already-active host transaction so callers can join their own
 * PostgreSQL transaction atomically with notification writes.
 */
export interface NotificationsSqlClient {
  /** Execute a parameterized SQL statement using `$1, $2, ...` placeholders and return rows. */
  readonly query: <T extends NotificationsSqlRow = NotificationsSqlRow>(
    statement: string,
    parameters?: readonly NotificationsSqlParameter[],
  ) => Promise<readonly T[]>;
  /**
   * Optional transaction runner executing `work` inside a single SQL transaction.
   * When omitted (e.g. an already-open transaction handle), store operations execute directly
   * on this client so they participate in the host's enclosing transaction.
   */
  readonly begin?: <T>(work: (tx: NotificationsSqlClient) => Promise<T>) => Promise<T>;
}

/** Structural shape matching `@netscript/database/pg-fast`'s `PgFastSqlClient`. */
export interface PgFastLikeClient {
  readonly unsafe: <T extends NotificationsSqlRow = NotificationsSqlRow>(
    statement: string,
    parameters?: readonly NotificationsSqlParameter[],
  ) => Promise<readonly T[]>;
  readonly begin?: <T>(work: (tx: PgFastLikeClient) => Promise<T>) => Promise<T>;
}

/** Structural shape matching Prisma `PrismaClient` or an interactive transaction client `tx`. */
export interface PrismaLikeSqlClient {
  readonly $queryRawUnsafe: <T = unknown>(
    query: string,
    ...values: unknown[]
  ) => Promise<T>;
  readonly $transaction?: <T>(
    fn: (tx: PrismaLikeSqlClient) => Promise<T>,
  ) => Promise<T>;
}

/** Structural shape matching `pg` `Pool` / `PoolClient`. */
export interface PgPoolLikeClient {
  readonly query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly NotificationsSqlRow[] }>;
  readonly connect?: () => Promise<
    PgPoolLikeClient & { readonly release: () => void }
  >;
}

/** Adapt a `@netscript/database/pg-fast` client (pool or `sql.begin(tx)`) into {@linkcode NotificationsSqlClient}. */
export function adaptPgFastClient(
  client: PgFastLikeClient,
  options: { readonly inTransaction?: boolean } = {},
): NotificationsSqlClient {
  return {
    query: <T extends NotificationsSqlRow = NotificationsSqlRow>(
      statement: string,
      parameters?: readonly NotificationsSqlParameter[],
    ) => client.unsafe<T>(statement, parameters ? [...parameters] : []),
    ...(!options.inTransaction && typeof client.begin === 'function'
      ? {
        begin: <T>(work: (tx: NotificationsSqlClient) => Promise<T>) =>
          client.begin!((tx) => work(adaptPgFastClient(tx, { inTransaction: true }))),
      }
      : {}),
  };
}

/**
 * Adapt a Prisma `PrismaClient` OR an active Prisma interactive transaction client (`tx`) into
 * {@linkcode NotificationsSqlClient}.
 *
 * Pass `tx` inside `prisma.$transaction(async (tx) => ...)` with `{ inTransaction: true }` (or
 * omit `$transaction` on `tx`) to commit host business writes and notifications in ONE atomic
 * PostgreSQL transaction.
 */
export function adaptPrismaSqlClient(
  client: PrismaLikeSqlClient,
  options: { readonly inTransaction?: boolean } = {},
): NotificationsSqlClient {
  return {
    query: async <T extends NotificationsSqlRow = NotificationsSqlRow>(
      statement: string,
      parameters: readonly NotificationsSqlParameter[] = [],
    ): Promise<readonly T[]> => {
      const rows = await client.$queryRawUnsafe<readonly T[]>(statement, ...parameters);
      return Array.isArray(rows) ? rows : [];
    },
    ...(!options.inTransaction && typeof client.$transaction === 'function'
      ? {
        begin: <T>(work: (tx: NotificationsSqlClient) => Promise<T>) =>
          client.$transaction!((tx) => work(adaptPrismaSqlClient(tx, { inTransaction: true }))),
      }
      : {}),
  };
}

/** Adapt a `node-postgres` (`pg`) `Pool` or transaction `PoolClient` into {@linkcode NotificationsSqlClient}. */
export function adaptPgPoolClient(
  client: PgPoolLikeClient,
  options: { readonly inTransaction?: boolean } = {},
): NotificationsSqlClient {
  return {
    query: async <T extends NotificationsSqlRow = NotificationsSqlRow>(
      statement: string,
      parameters: readonly NotificationsSqlParameter[] = [],
    ): Promise<readonly T[]> => {
      const res = await client.query(statement, [...parameters]);
      return res.rows as readonly T[];
    },
    ...(!options.inTransaction && typeof client.connect === 'function'
      ? {
        begin: async <T>(work: (tx: NotificationsSqlClient) => Promise<T>): Promise<T> => {
          const conn = await client.connect!();
          try {
            await conn.query('BEGIN');
            const out = await work(adaptPgPoolClient(conn, { inTransaction: true }));
            await conn.query('COMMIT');
            return out;
          } catch (err) {
            try {
              await conn.query('ROLLBACK');
            } catch {
              // Preserve original error
            }
            throw err;
          } finally {
            conn.release();
          }
        },
      }
      : {}),
  };
}

const PG_IDENT_PATTERN = /^[a-z_][a-z0-9_]*$/i;

/** Current PostgreSQL schema version for `@netscript/plugin-notifications-core/postgres` (RFC 0021 + `#2912`). */
export const NOTIFICATIONS_POSTGRES_SCHEMA_VERSION: number = 2;

/** Options configuring PostgreSQL schema and table prefix for notification stores. */
export interface PostgresNotificationSchemaOptions {
  /** PostgreSQL schema name (default `'public'`). */
  readonly schema?: string;
  /** Table name prefix (default `'ns_notif_'`). */
  readonly tablePrefix?: string;
}

/** Resolved quoted PostgreSQL table identifiers for all notification store tables. */
export interface PostgresNotificationTables {
  readonly schema: string;
  readonly tablePrefix: string;
  readonly inbox: string;
  readonly actionClaims: string;
  readonly actionLocks: string;
  readonly endpoints: string;
  readonly bindings: string;
  readonly topics: string;
  readonly topicSubscribers: string;
  readonly preferences: string;
  readonly outboxIntents: string;
  readonly fanoutTasks: string;
  readonly erasureFences: string;
  readonly ledger: string;
  readonly operations: string;
  readonly suppressions: string;
  readonly providerHolds: string;
  readonly messageCorrelations: string;
  readonly webhookDedupe: string;
  readonly rateLimits: string;
}

function assertPgIdent(value: string, label: string): string {
  if (!PG_IDENT_PATTERN.test(value)) {
    throw new RangeError(
      `Invalid PostgreSQL ${label} "${value}": must match ${PG_IDENT_PATTERN.source}.`,
    );
  }
  return value;
}

/** Resolve validated, schema-qualified PostgreSQL table names for notification stores. */
export function resolvePostgresNotificationTables(
  options: PostgresNotificationSchemaOptions = {},
): PostgresNotificationTables {
  const schema = assertPgIdent(options.schema ?? 'public', 'schema');
  const tablePrefix = assertPgIdent(options.tablePrefix ?? 'ns_notif_', 'tablePrefix');
  const qual = (suffix: string) => `"${schema}"."${tablePrefix}${suffix}"`;
  return {
    schema,
    tablePrefix,
    inbox: qual('inbox'),
    actionClaims: qual('action_claims'),
    actionLocks: qual('action_locks'),
    endpoints: qual('endpoints'),
    bindings: qual('bindings'),
    topics: qual('topics'),
    topicSubscribers: qual('topic_subscribers'),
    preferences: qual('preferences'),
    outboxIntents: qual('outbox_intents'),
    fanoutTasks: qual('fanout_tasks'),
    erasureFences: qual('erasure_fences'),
    ledger: qual('ledger'),
    operations: qual('operations'),
    suppressions: qual('suppressions'),
    providerHolds: qual('provider_holds'),
    messageCorrelations: qual('message_correlations'),
    webhookDedupe: qual('webhook_dedupe'),
    rateLimits: qual('rate_limits'),
  };
}

/**
 * Build idempotent PostgreSQL DDL statements creating all tables and indexes required by
 * {@linkcode createPostgresNotificationStores}.
 */
export function buildNotificationsPostgresSchemaStatements(
  options: PostgresNotificationSchemaOptions = {},
): readonly string[] {
  const t = resolvePostgresNotificationTables(options);
  const p = t.tablePrefix;
  return [
    `CREATE TABLE IF NOT EXISTS ${t.inbox} (
      tenant_key TEXT NOT NULL,
      recipient_key TEXT NOT NULL,
      id TEXT NOT NULL,
      version INTEGER NOT NULL,
      principal_id TEXT NOT NULL,
      contract_version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      created_at_ms BIGINT NOT NULL,
      seen_at_ms BIGINT,
      read_at_ms BIGINT,
      archived_at_ms BIGINT,
      snoozed_until_ms BIGINT,
      snooze_lease_token TEXT,
      snooze_lease_until_ms BIGINT,
      updated_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL,
      PRIMARY KEY (tenant_key, recipient_key, id)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}inbox_scope_created_idx"
      ON ${t.inbox} (tenant_key, recipient_key, created_at_ms DESC, id DESC)`,
    `CREATE INDEX IF NOT EXISTS "${p}inbox_snooze_due_idx"
      ON ${t.inbox} (snoozed_until_ms ASC)
      WHERE snoozed_until_ms IS NOT NULL AND archived_at_ms IS NULL`,
    `CREATE INDEX IF NOT EXISTS "${p}inbox_created_idx"
      ON ${t.inbox} (created_at_ms ASC)`,

    `CREATE TABLE IF NOT EXISTS ${t.actionClaims} (
      tenant_key TEXT NOT NULL,
      recipient_key TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      action_id TEXT NOT NULL,
      action_idempotency_key TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      claim_token TEXT,
      state TEXT NOT NULL,
      summary TEXT,
      lease_expires_at_ms BIGINT,
      updated_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, recipient_key, notification_id, action_id, action_idempotency_key)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}action_claims_updated_idx"
      ON ${t.actionClaims} (updated_at_ms ASC)`,

    `CREATE TABLE IF NOT EXISTS ${t.actionLocks} (
      tenant_key TEXT NOT NULL,
      recipient_key TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      action_id TEXT NOT NULL,
      claim_token TEXT NOT NULL,
      action_idempotency_key TEXT NOT NULL,
      lease_expires_at_ms BIGINT NOT NULL,
      settled BOOLEAN NOT NULL DEFAULT FALSE,
      PRIMARY KEY (tenant_key, recipient_key, notification_id, action_id)
    )`,

    `CREATE TABLE IF NOT EXISTS ${t.endpoints} (
      tenant_key TEXT NOT NULL,
      id TEXT NOT NULL,
      provider TEXT NOT NULL,
      address_digest TEXT NOT NULL,
      generation INTEGER NOT NULL,
      credential_version TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL,
      PRIMARY KEY (tenant_key, id),
      UNIQUE (tenant_key, provider, address_digest)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}endpoints_cred_idx"
      ON ${t.endpoints} (provider, credential_version, status)`,

    `CREATE TABLE IF NOT EXISTS ${t.bindings} (
      tenant_key TEXT NOT NULL,
      id TEXT NOT NULL,
      version INTEGER NOT NULL,
      endpoint_id TEXT NOT NULL,
      endpoint_generation INTEGER NOT NULL,
      owner_type TEXT NOT NULL,
      owner_principal_id TEXT,
      owner_session_id TEXT,
      owner_capability_scope TEXT,
      owner_grant_id TEXT,
      device_id TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL,
      PRIMARY KEY (tenant_key, id)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}bindings_principal_idx"
      ON ${t.bindings} (tenant_key, owner_principal_id)
      WHERE owner_type = 'principal'`,
    `CREATE INDEX IF NOT EXISTS "${p}bindings_capability_idx"
      ON ${t.bindings} (tenant_key, owner_capability_scope, owner_grant_id)
      WHERE owner_type = 'capability'`,
    `CREATE INDEX IF NOT EXISTS "${p}bindings_endpoint_idx"
      ON ${t.bindings} (tenant_key, endpoint_id)`,
    `CREATE INDEX IF NOT EXISTS "${p}bindings_session_idx"
      ON ${t.bindings} (tenant_key, owner_session_id)
      WHERE owner_session_id IS NOT NULL`,

    `CREATE TABLE IF NOT EXISTS ${t.topics} (
      tenant_key TEXT NOT NULL,
      topic_key TEXT NOT NULL,
      label TEXT,
      updated_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, topic_key)
    )`,

    `CREATE TABLE IF NOT EXISTS ${t.topicSubscribers} (
      tenant_key TEXT NOT NULL,
      topic_key TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      subscribed_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, topic_key, principal_id)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}topic_subs_principal_idx"
      ON ${t.topicSubscribers} (tenant_key, principal_id)`,

    `CREATE TABLE IF NOT EXISTS ${t.preferences} (
      tenant_key TEXT NOT NULL,
      recipient_key TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL,
      PRIMARY KEY (tenant_key, recipient_key)
    )`,

    `CREATE TABLE IF NOT EXISTS ${t.outboxIntents} (
      delivery_id TEXT NOT NULL PRIMARY KEY,
      tenant_key TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'push',
      recipient_key TEXT,
      binding_id TEXT,
      status TEXT NOT NULL,
      attempt_version INTEGER NOT NULL,
      attempt_count INTEGER NOT NULL,
      retry_budget_used INTEGER NOT NULL DEFAULT 0,
      audit_recipient_digest TEXT,
      lease_token TEXT,
      lease_expires_at_ms BIGINT,
      next_attempt_at_ms BIGINT NOT NULL,
      updated_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}outbox_due_idx"
      ON ${t.outboxIntents} (next_attempt_at_ms ASC)
      WHERE status IN ('pending', 'deferred', 'leased', 'sending')`,
    `CREATE INDEX IF NOT EXISTS "${p}outbox_owner_idx"
      ON ${t.outboxIntents} (tenant_key, binding_id)
      WHERE status IN ('pending', 'deferred')`,
    `CREATE INDEX IF NOT EXISTS "${p}outbox_notification_idx"
      ON ${t.outboxIntents} (tenant_key, notification_id)
      WHERE status IN ('pending', 'deferred')`,
    `CREATE INDEX IF NOT EXISTS "${p}outbox_recipient_idx"
      ON ${t.outboxIntents} (tenant_key, recipient_key)
      WHERE status IN ('pending', 'deferred', 'ambiguous')`,
    `CREATE INDEX IF NOT EXISTS "${p}outbox_quarantined_idx"
      ON ${t.outboxIntents} (tenant_key, channel, updated_at_ms DESC)
      WHERE status = 'ambiguous'`,

    `CREATE TABLE IF NOT EXISTS ${t.fanoutTasks} (
      task_id TEXT NOT NULL PRIMARY KEY,
      tenant_key TEXT NOT NULL,
      status TEXT NOT NULL,
      version INTEGER NOT NULL,
      lease_token TEXT,
      lease_expires_at_ms BIGINT,
      updated_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}fanout_pending_idx"
      ON ${t.fanoutTasks} (updated_at_ms ASC)
      WHERE status = 'pending'`,

    `CREATE TABLE IF NOT EXISTS ${t.erasureFences} (
      tenant_key TEXT NOT NULL,
      recipient_key TEXT NOT NULL,
      erased_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, recipient_key)
    )`,

    `CREATE TABLE IF NOT EXISTS ${t.ledger} (
      id TEXT NOT NULL PRIMARY KEY,
      tenant_key TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      provider TEXT,
      outcome_status TEXT NOT NULL,
      recorded_at_ms BIGINT NOT NULL,
      dto JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}ledger_recorded_idx"
      ON ${t.ledger} (recorded_at_ms DESC, id DESC)`,
    `CREATE INDEX IF NOT EXISTS "${p}ledger_tenant_recorded_idx"
      ON ${t.ledger} (tenant_key, recorded_at_ms DESC, id DESC)`,

    `CREATE TABLE IF NOT EXISTS ${t.operations} (
      tenant_key TEXT NOT NULL,
      namespace TEXT NOT NULL,
      idempotency_hash TEXT NOT NULL,
      op_id TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, namespace, idempotency_hash)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}operations_created_idx"
      ON ${t.operations} (created_at_ms ASC)`,

    `CREATE TABLE IF NOT EXISTS ${t.suppressions} (
      tenant_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      recipient_digest TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      reason TEXT NOT NULL,
      scope_json JSONB NOT NULL,
      source_provider TEXT,
      source_event_id TEXT,
      created_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, channel, recipient_digest, scope_key)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}suppressions_tenant_idx"
      ON ${t.suppressions} (tenant_key, channel, created_at_ms DESC)`,

    `CREATE TABLE IF NOT EXISTS ${t.providerHolds} (
      tenant_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      provider TEXT NOT NULL,
      route_identity TEXT NOT NULL,
      reason_code TEXT NOT NULL,
      hold_until_ms BIGINT NOT NULL,
      updated_at_ms BIGINT NOT NULL,
      PRIMARY KEY (tenant_key, channel, provider, route_identity)
    )`,
    `CREATE INDEX IF NOT EXISTS "${p}provider_holds_until_idx"
      ON ${t.providerHolds} (tenant_key, hold_until_ms DESC)`,

    `CREATE TABLE IF NOT EXISTS ${t.messageCorrelations} (
      provider TEXT NOT NULL,
      provider_account_id TEXT NOT NULL,
      provider_message_id TEXT NOT NULL,
      tenant_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      category TEXT NOT NULL,
      recipient_digest TEXT NOT NULL,
      created_at_ms BIGINT NOT NULL,
      PRIMARY KEY (provider, provider_account_id, provider_message_id)
    )`,

    `CREATE TABLE IF NOT EXISTS ${t.webhookDedupe} (
      provider TEXT NOT NULL,
      provider_account_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      claimed_at_ms BIGINT NOT NULL,
      expires_at_ms BIGINT,
      PRIMARY KEY (provider, provider_account_id, event_id)
    )`,

    `CREATE TABLE IF NOT EXISTS ${t.rateLimits} (
      tenant_key TEXT NOT NULL,
      recipient_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      window_start_ms BIGINT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (tenant_key, recipient_key, channel, window_start_ms)
    )`,
  ];
}

/**
 * Build idempotent PostgreSQL upgrade statements transitioning an existing database from schema
 * version `from` to `to` (RFC 0021 §4.5.1, `#2912`).
 */
export function buildNotificationsPostgresSchemaUpgradeStatements(
  options: PostgresNotificationSchemaOptions & {
    readonly from: number;
    readonly to?: number;
  },
): readonly string[] {
  const target = options.to ?? NOTIFICATIONS_POSTGRES_SCHEMA_VERSION;
  if (options.from >= target) return [];
  const t = resolvePostgresNotificationTables(options);
  const p = t.tablePrefix;
  const statements: string[] = [];
  if (options.from < 2 && target >= 2) {
    statements.push(
      `ALTER TABLE ${t.outboxIntents} ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'push'`,
      `ALTER TABLE ${t.outboxIntents} ADD COLUMN IF NOT EXISTS recipient_key TEXT`,
      `ALTER TABLE ${t.outboxIntents} ALTER COLUMN binding_id DROP NOT NULL`,
      `ALTER TABLE ${t.outboxIntents} ADD COLUMN IF NOT EXISTS retry_budget_used INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE ${t.outboxIntents} ADD COLUMN IF NOT EXISTS audit_recipient_digest TEXT`,
      `CREATE INDEX IF NOT EXISTS "${p}outbox_recipient_idx"
        ON ${t.outboxIntents} (tenant_key, recipient_key)
        WHERE status IN ('pending', 'deferred', 'ambiguous')`,
      `CREATE INDEX IF NOT EXISTS "${p}outbox_quarantined_idx"
        ON ${t.outboxIntents} (tenant_key, channel, updated_at_ms DESC)
        WHERE status = 'ambiguous'`,
      `CREATE TABLE IF NOT EXISTS ${t.suppressions} (
        tenant_key TEXT NOT NULL,
        channel TEXT NOT NULL,
        recipient_digest TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        reason TEXT NOT NULL,
        scope_json JSONB NOT NULL,
        source_provider TEXT,
        source_event_id TEXT,
        created_at_ms BIGINT NOT NULL,
        PRIMARY KEY (tenant_key, channel, recipient_digest, scope_key)
      )`,
      `CREATE INDEX IF NOT EXISTS "${p}suppressions_tenant_idx"
        ON ${t.suppressions} (tenant_key, channel, created_at_ms DESC)`,
      `CREATE TABLE IF NOT EXISTS ${t.providerHolds} (
        tenant_key TEXT NOT NULL,
        channel TEXT NOT NULL,
        provider TEXT NOT NULL,
        route_identity TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        hold_until_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL,
        PRIMARY KEY (tenant_key, channel, provider, route_identity)
      )`,
      `CREATE INDEX IF NOT EXISTS "${p}provider_holds_until_idx"
        ON ${t.providerHolds} (tenant_key, hold_until_ms DESC)`,
      `CREATE TABLE IF NOT EXISTS ${t.messageCorrelations} (
        provider TEXT NOT NULL,
        provider_account_id TEXT NOT NULL,
        provider_message_id TEXT NOT NULL,
        tenant_key TEXT NOT NULL,
        channel TEXT NOT NULL,
        notification_id TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        category TEXT NOT NULL,
        recipient_digest TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        PRIMARY KEY (provider, provider_account_id, provider_message_id)
      )`,
      `CREATE TABLE IF NOT EXISTS ${t.webhookDedupe} (
        provider TEXT NOT NULL,
        provider_account_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        claimed_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT,
        PRIMARY KEY (provider, provider_account_id, event_id)
      )`,
      `CREATE TABLE IF NOT EXISTS ${t.rateLimits} (
        tenant_key TEXT NOT NULL,
        recipient_key TEXT NOT NULL,
        channel TEXT NOT NULL,
        window_start_ms BIGINT NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (tenant_key, recipient_key, channel, window_start_ms)
      )`,
    );
  }
  return statements;
}

/** Complete semicolon-joined DDL script for creating all notification tables in PostgreSQL. */
export function buildNotificationsPostgresSchemaSql(
  options: PostgresNotificationSchemaOptions = {},
): string {
  return `${buildNotificationsPostgresSchemaStatements(options).join(';\n\n')};\n`;
}

/** Execute idempotent DDL statements to ensure all notification PostgreSQL tables & indexes exist. */
export async function ensurePostgresNotificationSchema(
  client: NotificationsSqlClient,
  options: PostgresNotificationSchemaOptions = {},
): Promise<void> {
  const statements = buildNotificationsPostgresSchemaStatements(options);
  for (const stmt of statements) {
    await client.query(stmt);
  }
}
