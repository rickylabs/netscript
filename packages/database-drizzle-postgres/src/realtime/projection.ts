import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { replication, type ReplicationRelation } from 'drizzle-orm/postgres/client/replication';
import { createNativePostgresPool } from '../adapters/postgres-pool.ts';
import { mapPostgresError } from '../domain/errors.ts';
import { pgIdentifier, physicalName, targetIdentifier } from '../domain/identifiers.ts';
import { validateSlotName } from './standard-schema.ts';
import type {
  CdcProjectedChange,
  CdcStreamProjection,
  CdcStreamProjectionOptions,
  PostgresCdcPreflightReport,
} from './types.ts';

/**
 * Declare a tenant-safe, column-pruned PostgreSQL WAL CDC projection.
 *
 * Derives a deterministic replication slot `ns_<space>_<name>` and publication
 * `ns_pub_<space>_<name>`, validates table/field identifiers, and guarantees every
 * emitted row is pruned strictly to `fields` with fail-closed `routingKey` resolution.
 *
 * @param options Space, name, subscribed tables, allowlisted fields, and routing key resolver.
 * @returns Frozen `CdcStreamProjection` consumed by `createPostgresCdcPort` and `bindCdcStreamProxy`.
 * @example
 * ```ts
 * import { defineCdcStreamProjection } from '@netscript/database-drizzle-postgres/realtime';
 * const proj = defineCdcStreamProjection({
 *   space: 'orders',
 *   name: 'live',
 *   tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
 *   fields: ['id', 'tenant_id', 'status'],
 *   routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:orders`,
 * });
 * ```
 */
export function defineCdcStreamProjection<
  TRow extends Record<string, unknown> = Record<string, unknown>,
>(
  options: CdcStreamProjectionOptions<TRow>,
): CdcStreamProjection<TRow> {
  const space = pgIdentifier(options.space, 'space');
  const name = pgIdentifier(options.name, 'projection name');
  const schema = pgIdentifier(options.schema ?? space, 'schema');
  const slotName = validateSlotName(`ns_${space}_${name}`);
  const publicationName = pgIdentifier(`ns_pub_${space}_${name}`, 'publication');
  const tenantScoped = options.tenantScoped !== false;
  const initialSnapshot = options.initialSnapshot !== false;
  const entityType = options.entityType?.trim() || `${space}.${name}`;

  if (!Array.isArray(options.tables) || options.tables.length === 0) {
    throw new TypeError('defineCdcStreamProjection requires at least one table.');
  }
  if (!Array.isArray(options.fields) || options.fields.length === 0) {
    throw new TypeError('defineCdcStreamProjection requires a non-empty fields allowlist.');
  }
  if (typeof options.routingKey !== 'function') {
    throw new TypeError('defineCdcStreamProjection requires a routingKey function.');
  }

  const fieldSet = new Set<string>();
  const fields: (keyof TRow & string)[] = [];
  for (const field of options.fields) {
    const safeField = physicalName(field, 'field');
    if (fieldSet.has(safeField)) continue;
    fieldSet.add(safeField);
    fields.push(safeField as keyof TRow & string);
  }

  const seenTables = new Set<string>();
  const tables = options.tables.map((entry) => {
    const table = physicalName(entry.table, 'table');
    if (seenTables.has(table)) {
      throw new TypeError(`Duplicate table '${table}' in CDC projection '${name}'.`);
    }
    seenTables.add(table);
    if (!Array.isArray(entry.pkColumns) || entry.pkColumns.length === 0) {
      throw new TypeError(`CDC projection table '${table}' requires pkColumns.`);
    }
    const pkColumns = Object.freeze(
      entry.pkColumns.map((col: string) => physicalName(col, 'pk column')),
    );
    const tenantColumn = entry.tenantColumn !== undefined
      ? physicalName(entry.tenantColumn, 'tenant column')
      : (tenantScoped ? 'tenant_id' : null);
    if (tenantScoped && tenantColumn === null) {
      throw new TypeError(`Tenant-scoped CDC projection table '${table}' requires tenantColumn.`);
    }
    return Object.freeze({ table, pkColumns, tenantColumn });
  });

  return Object.freeze({
    space,
    name,
    schema,
    slotName,
    publicationName,
    entityType,
    tables: Object.freeze(tables),
    fields: Object.freeze(fields),
    initialSnapshot,
    tenantScoped,
    routingKey: options.routingKey,
  });
}

/** Prune a raw database row strictly to the projection's `fields` allowlist. */
export function pruneProjectedRow<TRow extends Record<string, unknown>>(
  raw: Readonly<Record<string, unknown>> | null,
  fields: readonly (keyof TRow & string)[],
): Partial<TRow> | null {
  if (!raw) return null;
  const pruned: Record<string, unknown> = {};
  for (const field of fields) {
    if (Object.hasOwn(raw, field)) {
      pruned[field] = raw[field];
    }
  }
  return Object.freeze(pruned) as Partial<TRow>;
}

/** Build deterministic composite or scalar PK text from a row. */
export function extractProjectedPk(
  raw: Readonly<Record<string, unknown>>,
  pkColumns: readonly string[],
  target: string,
  space: string,
  table: string,
): string {
  const parts: string[] = [];
  for (const col of pkColumns) {
    const val = raw[col];
    if (val === undefined || val === null || String(val).length === 0) {
      throw new DbError('db.rls.denied', { target, space, entity: table });
    }
    parts.push(String(val));
  }
  return parts.join(':');
}

/** Resolve routing key fail-closed; missing tenant or empty/control-byte keys throw `db.rls.denied`. */
export function resolveRoutingKeyFailClosed(
  projection: CdcStreamProjection,
  raw: Readonly<Record<string, unknown>>,
  tenantColumn: string | null,
  target: string,
  table: string,
): string {
  if (projection.tenantScoped && tenantColumn !== null) {
    const tenantVal = raw[tenantColumn];
    if (
      tenantVal === undefined || tenantVal === null ||
      (typeof tenantVal === 'string' && !tenantVal.trim()) ||
      String(tenantVal).includes('\0')
    ) {
      throw new DbError('db.rls.denied', { target, space: projection.space, entity: table });
    }
  }
  let key: unknown;
  try {
    key = projection.routingKey(raw);
  } catch {
    throw new DbError('db.rls.denied', { target, space: projection.space, entity: table });
  }
  if (
    typeof key !== 'string' || !key.trim() || key.includes('\0') ||
    /(?:^|:)(?:undefined|null)(?::|$)/.test(key)
  ) {
    throw new DbError('db.rls.denied', { target, space: projection.space, entity: table });
  }
  return key.trim();
}

/** Verify a mid-stream pgoutput `{ kind: 'relation' }` announce still carries `tenantColumn` in replica identity. */
export function verifyRelationReplicaIdentity(
  relation: ReplicationRelation,
  projection: CdcStreamProjection,
  target: string,
): void {
  if (!projection.tenantScoped) return;
  const spec = projection.tables.find(
    (entry) => entry.table === relation.table && projection.schema === relation.schema,
  );
  if (!spec || spec.tenantColumn === null) return;
  if (relation.replicaIdentity === 'f') return;
  const keyNames = relation.columns.filter((c) => c.key).map((c) => c.name);
  if (!keyNames.includes(spec.tenantColumn)) {
    throw new DbError('db.rls.denied', {
      target,
      space: projection.space,
      entity: `${relation.schema}.${relation.table}`,
    });
  }
}

/** Project one raw WAL row change into one (or two on tenant move) column-pruned `CdcProjectedChange`s. */
export function projectRowChange(
  params: Readonly<{
    readonly kind: 'insert' | 'update' | 'delete';
    readonly table: string;
    readonly pkColumns: readonly string[];
    readonly tenantColumn: string | null;
    readonly newRow: Readonly<Record<string, unknown>> | null;
    readonly oldRow: Readonly<Record<string, unknown>> | null;
    readonly projection: CdcStreamProjection;
    readonly target: string;
    readonly commitLsn: string;
    readonly endLsn: string;
    readonly sourceGenerationId: string;
    readonly startOrdinal: number;
    readonly isSnapshot: boolean;
  }>,
): readonly CdcProjectedChange[] {
  const {
    kind,
    table,
    pkColumns,
    tenantColumn,
    newRow,
    oldRow,
    projection,
    target,
    commitLsn,
    endLsn,
    sourceGenerationId,
    isSnapshot,
  } = params;
  let ordinal = params.startOrdinal;

  const mkChange = (
    op: 'upsert' | 'delete',
    streamKey: string,
    pk: string,
    row: Readonly<Record<string, unknown>> | null,
    prev: Readonly<Record<string, unknown>> | null,
  ): CdcProjectedChange =>
    Object.freeze({
      op,
      entityType: projection.entityType,
      streamKey,
      table,
      pk,
      row: pruneProjectedRow(row, projection.fields),
      oldRow: pruneProjectedRow(prev, projection.fields),
      commitLsn,
      endLsn,
      sourceGenerationId,
      changeOrdinal: ordinal++,
      idempotencyKey: `${projection.space}.${projection.name}:${pk}:${commitLsn}`,
      isSnapshot,
    });

  if (kind === 'insert') {
    if (!newRow) {
      throw new DbError('db.rls.denied', { target, space: projection.space, entity: table });
    }
    const streamKey = resolveRoutingKeyFailClosed(projection, newRow, tenantColumn, target, table);
    const pk = extractProjectedPk(newRow, pkColumns, target, projection.space, table);
    return [mkChange('upsert', streamKey, pk, newRow, null)];
  }

  if (kind === 'delete') {
    if (!oldRow) {
      throw new DbError('db.rls.denied', { target, space: projection.space, entity: table });
    }
    const streamKey = resolveRoutingKeyFailClosed(projection, oldRow, tenantColumn, target, table);
    const pk = extractProjectedPk(oldRow, pkColumns, target, projection.space, table);
    return [mkChange('delete', streamKey, pk, null, oldRow)];
  }

  if (!newRow) {
    throw new DbError('db.rls.denied', { target, space: projection.space, entity: table });
  }
  const newKey = resolveRoutingKeyFailClosed(projection, newRow, tenantColumn, target, table);
  const newPk = extractProjectedPk(newRow, pkColumns, target, projection.space, table);
  if (oldRow) {
    const oldKey = resolveRoutingKeyFailClosed(projection, oldRow, tenantColumn, target, table);
    if (oldKey !== newKey) {
      const oldPk = extractProjectedPk(oldRow, pkColumns, target, projection.space, table);
      return [
        mkChange('delete', oldKey, oldPk, null, oldRow),
        mkChange('upsert', newKey, newPk, newRow, null),
      ];
    }
  }
  return [mkChange('upsert', newKey, newPk, newRow, oldRow)];
}

/**
 * Preflight PostgreSQL logical WAL prerequisites (`wal_level = logical`, replication slots,
 * WAL senders, publication ownership, and composite/tenant `REPLICA IDENTITY` invariants).
 *
 * Fails closed with `DbError` before readiness if any prerequisite is violated.
 *
 * @param options Target, replication-capable connection URL, and projection to verify.
 * @returns Verified `PostgresCdcPreflightReport` including PostgreSQL `systemId` and `timeline`.
 * @example
 * ```ts
 * import { defineCdcStreamProjection, verifyCdcPrerequisites } from '@netscript/database-drizzle-postgres/realtime';
 * const proj = defineCdcStreamProjection({
 *   space: 'orders',
 *   name: 'live',
 *   tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
 *   fields: ['id', 'tenant_id', 'status'],
 *   routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:orders`,
 * });
 * const report = await verifyCdcPrerequisites({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 *   projection: proj,
 * });
 * ```
 */
export async function verifyCdcPrerequisites(
  options: Readonly<{
    readonly target: string;
    readonly connection: string;
    readonly projection: CdcStreamProjection;
  }>,
): Promise<PostgresCdcPreflightReport> {
  const target = targetIdentifier(options.target);
  const url = normalizePostgresConnectionString(options.connection);
  const { projection } = options;

  const pool = createNativePostgresPool({ target, url, max: 1 });
  let replConn: Awaited<ReturnType<typeof replication>> | undefined;
  try {
    const inspected = await pool.outsideTransaction(async (client) => {
      const settings = await client.query<{ name: string; setting: string }>(
        `SELECT name, setting FROM pg_catalog.pg_settings
         WHERE name IN ('wal_level', 'max_replication_slots', 'max_wal_senders')`,
      );
      const byName = new Map(settings.rows.map((row) => [row.name, row.setting]));
      const walLevel = byName.get('wal_level') ?? 'unknown';
      const maxReplicationSlots = Number.parseInt(byName.get('max_replication_slots') ?? '0', 10);
      const maxWalSenders = Number.parseInt(byName.get('max_wal_senders') ?? '0', 10);
      if (walLevel !== 'logical' || maxReplicationSlots < 1 || maxWalSenders < 1) {
        throw new DbError('db.capability.unsupported', { target, space: projection.space });
      }

      const pubRows = await client.query<{ pubname: string }>(
        `SELECT pubname FROM pg_catalog.pg_publication WHERE pubname = $1`,
        [projection.publicationName],
      );
      if (pubRows.rows.length === 0) {
        throw new DbError('db.policy.denied', {
          target,
          space: projection.space,
          entity: projection.publicationName,
        });
      }

      const verifiedTables: {
        readonly schema: string;
        readonly table: string;
        readonly replicaIdentity: 'd' | 'n' | 'f' | 'i';
        readonly keyColumns: readonly string[];
      }[] = [];

      for (const entry of projection.tables) {
        const entity = `${projection.schema}.${entry.table}`;
        const pubTableRows = await client.query<{ schemaname: string; tablename: string }>(
          `SELECT schemaname, tablename FROM pg_catalog.pg_publication_tables
           WHERE pubname = $1 AND schemaname = $2 AND tablename = $3`,
          [projection.publicationName, projection.schema, entry.table],
        );
        if (pubTableRows.rows.length === 0) {
          throw new DbError('db.policy.denied', { target, space: projection.space, entity });
        }

        const relRows = await client.query<{
          oid: number;
          relreplident: 'd' | 'n' | 'f' | 'i';
          rls_active: boolean;
          can_select: boolean;
        }>(
          `SELECT c.oid::int4 AS oid,
                  c.relreplident::text AS relreplident,
                  pg_catalog.row_security_active(c.oid) AS rls_active,
                  pg_catalog.has_table_privilege(c.oid, 'SELECT') AS can_select
           FROM pg_catalog.pg_class c
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`,
          [projection.schema, entry.table],
        );
        const rel = relRows.rows[0];
        if (!rel || rel.relreplident === 'n') {
          throw new DbError('db.rls.denied', { target, space: projection.space, entity });
        }

        const keyQuery = rel.relreplident === 'f'
          ? `SELECT attname FROM pg_catalog.pg_attribute WHERE attrelid = $1 AND attnum > 0 AND NOT attisdropped ORDER BY attnum`
          : `SELECT a.attname FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a
               ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
             WHERE i.indrelid = $1 AND ${
            rel.relreplident === 'i' ? 'i.indisreplident' : 'i.indisprimary'
          } = true
               AND a.attnum > 0 AND NOT a.attisdropped`;
        const keyResult = await client.query<{ attname: string }>(keyQuery, [rel.oid]);
        const keyColumns = keyResult.rows.map((c) => c.attname);

        if (
          projection.tenantScoped && entry.tenantColumn !== null &&
          !keyColumns.includes(entry.tenantColumn)
        ) {
          throw new DbError('db.rls.denied', { target, space: projection.space, entity });
        }

        if (projection.initialSnapshot) {
          if (!rel.can_select) {
            throw new DbError('db.policy.denied', {
              target,
              space: projection.space,
              entity,
            });
          }
          if (rel.rls_active) {
            throw new DbError('db.rls.snapshot_filtered', {
              target,
              space: projection.space,
              entity,
            });
          }
        }

        verifiedTables.push(Object.freeze({
          schema: projection.schema,
          table: entry.table,
          replicaIdentity: rel.relreplident,
          keyColumns: Object.freeze(keyColumns),
        }));
      }
      return { walLevel, maxReplicationSlots, maxWalSenders, verifiedTables };
    });

    replConn = await replication({ url });
    const identity = await replConn.identify();

    return Object.freeze({
      target,
      walLevel: inspected.walLevel,
      maxReplicationSlots: inspected.maxReplicationSlots,
      maxWalSenders: inspected.maxWalSenders,
      publication: projection.publicationName,
      systemId: identity.systemId,
      timeline: identity.timeline,
      verifiedTables: Object.freeze(inspected.verifiedTables),
    });
  } catch (error) {
    throw mapPostgresError(error, { target, space: projection.space });
  } finally {
    replConn?.end();
    await pool.end();
  }
}
