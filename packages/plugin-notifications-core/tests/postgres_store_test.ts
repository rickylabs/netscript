import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { z } from 'zod';
import {
  adaptPgFastClient,
  adaptPgPoolClient,
  adaptPrismaSqlClient,
  buildNotificationsPostgresSchemaSql,
  buildNotificationsPostgresSchemaStatements,
  createPostgresNotificationStores,
  ensurePostgresNotificationSchema,
  type NotificationsSqlClient,
  type NotificationsSqlParameter,
  type NotificationsSqlRow,
  resolvePostgresNotificationTables,
} from '../src/adapters/postgres/mod.ts';
import { defineNotificationContract, defineNotificationKind } from '../src/contract/mod.ts';
import { DEFAULT_TENANT_KEY } from '../src/domain/target/mod.ts';
import { createNotificationGateway, defineNotificationProjections } from '../src/server/mod.ts';
import {
  createDeterministicNotificationClock,
  verifyNotificationStoreConformance,
} from '../src/testing/mod.ts';

interface FakePgState {
  inbox: Map<string, Record<string, unknown>>;
  actionClaims: Map<string, Record<string, unknown>>;
  actionLocks: Map<string, Record<string, unknown>>;
  endpoints: Map<string, Record<string, unknown>>;
  bindings: Map<string, Record<string, unknown>>;
  topics: Map<string, Record<string, unknown>>;
  topicSubscribers: Map<string, Record<string, unknown>>;
  preferences: Map<string, Record<string, unknown>>;
  outboxIntents: Map<string, Record<string, unknown>>;
  fanoutTasks: Map<string, Record<string, unknown>>;
  erasureFences: Map<string, Record<string, unknown>>;
  ledger: Map<string, Record<string, unknown>>;
  operations: Map<string, Record<string, unknown>>;
  executedDdl: string[];
  beginCalls: number;
}

function cloneState(s: FakePgState): FakePgState {
  const cloneMap = (m: Map<string, Record<string, unknown>>) => {
    const out = new Map<string, Record<string, unknown>>();
    for (const [k, v] of m.entries()) {
      out.set(k, structuredClone(v));
    }
    return out;
  };
  return {
    inbox: cloneMap(s.inbox),
    actionClaims: cloneMap(s.actionClaims),
    actionLocks: cloneMap(s.actionLocks),
    endpoints: cloneMap(s.endpoints),
    bindings: cloneMap(s.bindings),
    topics: cloneMap(s.topics),
    topicSubscribers: cloneMap(s.topicSubscribers),
    preferences: cloneMap(s.preferences),
    outboxIntents: cloneMap(s.outboxIntents),
    fanoutTasks: cloneMap(s.fanoutTasks),
    erasureFences: cloneMap(s.erasureFences),
    ledger: cloneMap(s.ledger),
    operations: cloneMap(s.operations),
    executedDdl: [...s.executedDdl],
    beginCalls: s.beginCalls,
  };
}

function restoreState(target: FakePgState, snap: FakePgState): void {
  target.inbox = snap.inbox;
  target.actionClaims = snap.actionClaims;
  target.actionLocks = snap.actionLocks;
  target.endpoints = snap.endpoints;
  target.bindings = snap.bindings;
  target.topics = snap.topics;
  target.topicSubscribers = snap.topicSubscribers;
  target.preferences = snap.preferences;
  target.outboxIntents = snap.outboxIntents;
  target.fanoutTasks = snap.fanoutTasks;
  target.erasureFences = snap.erasureFences;
  target.ledger = snap.ledger;
  target.operations = snap.operations;
}

/**
 * In-memory transactional PostgreSQL SQL harness faithfully executing the exact parameterized SQL
 * emitted by `createPostgresNotificationStores` (with real transaction snapshot/rollback).
 */
function createFakePostgresHarness(): {
  readonly state: FakePgState;
  readonly client: NotificationsSqlClient;
  readonly makeTxView: () => NotificationsSqlClient;
} {
  const state: FakePgState = {
    inbox: new Map(),
    actionClaims: new Map(),
    actionLocks: new Map(),
    endpoints: new Map(),
    bindings: new Map(),
    topics: new Map(),
    topicSubscribers: new Map(),
    preferences: new Map(),
    outboxIntents: new Map(),
    fanoutTasks: new Map(),
    erasureFences: new Map(),
    ledger: new Map(),
    operations: new Map(),
    executedDdl: [],
    beginCalls: 0,
  };

  const execute = (
    statement: string,
    params: readonly NotificationsSqlParameter[] = [],
  ): Promise<readonly NotificationsSqlRow[]> => {
    const sql = statement.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('CREATE TABLE') || sql.startsWith('CREATE INDEX')) {
      state.executedDdl.push(sql);
      return Promise.resolve([]);
    }

    // --- OPERATIONS ---
    if (sql.startsWith('INSERT INTO') && sql.includes('ns_notif_operations')) {
      const key = `${params[0]}\0${params[1]}\0${params[2]}`;
      if (state.operations.has(key)) {
        return Promise.resolve([]);
      }
      state.operations.set(key, {
        tenant_key: params[0],
        namespace: params[1],
        idempotency_hash: params[2],
        op_id: params[3],
        notification_id: params[4],
        request_fingerprint: params[5],
        status: 'completed',
        created_at_ms: Number(params[6]),
      });
      return Promise.resolve([{ notification_id: params[4] }]);
    }
    if (
      sql.startsWith('SELECT notification_id, request_fingerprint') &&
      sql.includes('ns_notif_operations')
    ) {
      const row = state.operations.get(`${params[0]}\0${params[1]}\0${params[2]}`);
      return Promise.resolve(row ? [row] : []);
    }
    if (sql.startsWith('DELETE FROM') && sql.includes('ns_notif_operations')) {
      const cutoff = Number(params[0]);
      const limit = Number(params[1]);
      let removed = 0;
      for (const [k, row] of [...state.operations.entries()]) {
        if (removed >= limit) break;
        if (row.status === 'completed' && Number(row.created_at_ms) < cutoff) {
          state.operations.delete(k);
          removed++;
        }
      }
      return Promise.resolve([]);
    }

    // --- ERASURE FENCES ---
    if (sql.startsWith('INSERT INTO') && sql.includes('ns_notif_erasure_fences')) {
      const key = `${params[0]}\0${params[1]}`;
      const prev = state.erasureFences.get(key);
      const nextMs = prev
        ? Math.max(Number(prev.erased_at_ms), Number(params[2]))
        : Number(params[2]);
      state.erasureFences.set(key, {
        tenant_key: params[0],
        recipient_key: params[1],
        erased_at_ms: nextMs,
      });
      return Promise.resolve([]);
    }
    if (sql.startsWith('SELECT erased_at_ms FROM') && sql.includes('ns_notif_erasure_fences')) {
      const row = state.erasureFences.get(`${params[0]}\0${params[1]}`);
      return Promise.resolve(row ? [{ erased_at_ms: String(row.erased_at_ms) }] : []);
    }

    // --- INBOX ---
    if (sql.startsWith('INSERT INTO') && sql.includes('ns_notif_inbox')) {
      const key = `${params[0]}\0${params[1]}\0${params[2]}`;
      if (sql.includes('DO NOTHING') && state.inbox.has(key)) {
        return Promise.resolve([]);
      }
      state.inbox.set(key, {
        tenant_key: params[0],
        recipient_key: params[1],
        id: params[2],
        version: Number(params[3]),
        principal_id: params[4],
        contract_version: Number(params[5]),
        kind: params[6],
        category: params[7],
        severity: params[8],
        created_at_ms: Number(params[9]),
        seen_at_ms: params[10] === null ? null : Number(params[10]),
        read_at_ms: params[11] === null ? null : Number(params[11]),
        archived_at_ms: params[12] === null ? null : Number(params[12]),
        snoozed_until_ms: params[13] === null ? null : Number(params[13]),
        snooze_lease_token: params[14],
        snooze_lease_until_ms: params[15] === null ? null : Number(params[15]),
        updated_at_ms: Number(params[16]),
        dto: JSON.parse(String(params[17])),
      });
      return Promise.resolve([]);
    }
    if (sql.includes('COUNT(*) FILTER') && sql.includes('ns_notif_inbox')) {
      const items = [...state.inbox.values()].filter(
        (r) => r.tenant_key === params[0] && r.recipient_key === params[1],
      );
      return Promise.resolve([{
        all_count: String(
          items.filter((r) => r.archived_at_ms === null && r.snoozed_until_ms === null).length,
        ),
        unread_count: String(
          items.filter(
            (r) =>
              r.archived_at_ms === null && r.snoozed_until_ms === null && r.read_at_ms === null,
          ).length,
        ),
        snoozed_count: String(
          items.filter((r) => r.archived_at_ms === null && r.snoozed_until_ms !== null).length,
        ),
        archived_count: String(items.filter((r) => r.archived_at_ms !== null).length),
      }]);
    }
    if (
      sql.startsWith('SELECT dto FROM') && sql.includes('ns_notif_inbox') &&
      sql.includes('snoozed_until_ms <= $1')
    ) {
      const nowMs = Number(params[0]);
      const limit = Number(params[1]);
      const due = [...state.inbox.values()]
        .filter((r) =>
          r.archived_at_ms === null &&
          r.snoozed_until_ms !== null &&
          Number(r.snoozed_until_ms) <= nowMs &&
          (r.snooze_lease_until_ms === null || Number(r.snooze_lease_until_ms) <= nowMs)
        )
        .sort((a, b) =>
          Number(a.snoozed_until_ms) - Number(b.snoozed_until_ms) ||
          String(a.id).localeCompare(String(b.id))
        )
        .slice(0, limit);
      return Promise.resolve(due.map((r) => ({ dto: structuredClone(r.dto) })));
    }
    if (
      sql.startsWith('SELECT dto FROM') && sql.includes('ns_notif_inbox') &&
      sql.includes('snooze_lease_token = $6')
    ) {
      const row = state.inbox.get(`${params[0]}\0${params[1]}\0${params[2]}`);
      if (
        row &&
        Number(row.version) === Number(params[3]) &&
        row.archived_at_ms === null &&
        row.snoozed_until_ms !== null &&
        Number(row.snoozed_until_ms) === Number(params[4]) &&
        row.snooze_lease_token === params[5]
      ) {
        return Promise.resolve([{ dto: structuredClone(row.dto) }]);
      }
      return Promise.resolve([]);
    }
    if (
      sql.startsWith('SELECT dto FROM') && sql.includes('ns_notif_inbox') &&
      sql.includes('ORDER BY created_at_ms DESC')
    ) {
      let rows = [...state.inbox.values()].filter(
        (r) => r.tenant_key === params[0] && r.recipient_key === params[1],
      );
      if (sql.includes('AND archived_at_ms IS NOT NULL')) {
        rows = rows.filter((r) => r.archived_at_ms !== null);
      } else if (sql.includes('AND archived_at_ms IS NULL AND snoozed_until_ms IS NOT NULL')) {
        rows = rows.filter((r) => r.archived_at_ms === null && r.snoozed_until_ms !== null);
      } else if (sql.includes('AND read_at_ms IS NULL')) {
        rows = rows.filter(
          (r) => r.archived_at_ms === null && r.snoozed_until_ms === null && r.read_at_ms === null,
        );
      } else {
        rows = rows.filter((r) => r.archived_at_ms === null && r.snoozed_until_ms === null);
      }
      if (sql.includes('created_at_ms < $3')) {
        const curMs = Number(params[2]);
        const curId = String(params[3]);
        rows = rows.filter(
          (r) =>
            Number(r.created_at_ms) < curMs ||
            (Number(r.created_at_ms) === curMs && String(r.id) < curId),
        );
      }
      const limit = Number(params[params.length - 1]);
      rows.sort(
        (a, b) =>
          Number(b.created_at_ms) - Number(a.created_at_ms) ||
          String(b.id).localeCompare(String(a.id)),
      );
      return Promise.resolve(rows.slice(0, limit).map((r) => ({ dto: structuredClone(r.dto) })));
    }
    if (sql.startsWith('SELECT id FROM') && sql.includes('ns_notif_inbox')) {
      const rows = [...state.inbox.values()].filter(
        (r) =>
          r.tenant_key === params[0] &&
          r.recipient_key === params[1] &&
          r.archived_at_ms === null &&
          r.snoozed_until_ms === null &&
          r.read_at_ms === null,
      );
      return Promise.resolve(rows.map((r) => ({ id: r.id })));
    }
    if (
      sql.startsWith('SELECT dto FROM') && sql.includes('ns_notif_inbox') &&
      sql.includes('AND id = $3')
    ) {
      const row = state.inbox.get(`${params[0]}\0${params[1]}\0${params[2]}`);
      if (!row) return Promise.resolve([]);
      if (sql.includes('AND seen_at_ms IS NULL') && row.seen_at_ms !== null) {
        return Promise.resolve([]);
      }
      if (sql.includes('AND read_at_ms IS NULL') && row.read_at_ms !== null) {
        return Promise.resolve([]);
      }
      if (sql.includes('AND read_at_ms IS NOT NULL') && row.read_at_ms === null) {
        return Promise.resolve([]);
      }
      if (sql.includes('AND archived_at_ms IS NULL') && row.archived_at_ms !== null) {
        return Promise.resolve([]);
      }
      if (sql.includes('AND archived_at_ms IS NOT NULL') && row.archived_at_ms === null) {
        return Promise.resolve([]);
      }
      return Promise.resolve([{ dto: structuredClone(row.dto) }]);
    }
    if (sql.startsWith('UPDATE') && sql.includes('ns_notif_inbox')) {
      const row = state.inbox.get(`${params[0]}\0${params[1]}\0${params[2]}`);
      if (!row) return Promise.resolve([]);
      if (sql.includes('SET snooze_lease_token = $4')) {
        row.snooze_lease_token = params[3];
        row.snooze_lease_until_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else if (sql.includes('SET version = $4, seen_at_ms = $5, read_at_ms = $6')) {
        row.version = Number(params[3]);
        row.seen_at_ms = Number(params[4]);
        row.read_at_ms = Number(params[5]);
        row.updated_at_ms = Number(params[5]);
        row.dto = JSON.parse(String(params[6]));
      } else if (sql.includes('SET version = $4, seen_at_ms = $5')) {
        row.version = Number(params[3]);
        row.seen_at_ms = Number(params[4]);
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else if (sql.includes('SET version = $4, read_at_ms = NULL')) {
        row.version = Number(params[3]);
        row.read_at_ms = null;
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else if (sql.includes('SET version = $4, archived_at_ms = $5')) {
        row.version = Number(params[3]);
        row.archived_at_ms = Number(params[4]);
        row.snoozed_until_ms = null;
        row.snooze_lease_token = null;
        row.snooze_lease_until_ms = null;
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else if (sql.includes('SET version = $4, archived_at_ms = NULL, snoozed_until_ms = $5')) {
        row.version = Number(params[3]);
        row.archived_at_ms = null;
        row.snoozed_until_ms = Number(params[4]);
        row.snooze_lease_token = null;
        row.snooze_lease_until_ms = null;
        row.updated_at_ms = Number(params[5]);
        row.dto = JSON.parse(String(params[6]));
      } else if (sql.includes('SET version = $4, archived_at_ms = NULL, updated_at_ms = $5')) {
        row.version = Number(params[3]);
        row.archived_at_ms = null;
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else if (sql.includes('SET version = $4, snoozed_until_ms = NULL, read_at_ms = NULL')) {
        if (Number(row.version) !== Number(params[6])) return Promise.resolve([]);
        row.version = Number(params[3]);
        row.snoozed_until_ms = null;
        row.read_at_ms = null;
        row.snooze_lease_token = null;
        row.snooze_lease_until_ms = null;
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else if (sql.includes('SET version = $4, snoozed_until_ms = NULL')) {
        row.version = Number(params[3]);
        row.snoozed_until_ms = null;
        row.snooze_lease_token = null;
        row.snooze_lease_until_ms = null;
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      } else {
        row.version = Number(params[3]);
        row.updated_at_ms = Number(params[4]);
        row.dto = JSON.parse(String(params[5]));
      }
      return Promise.resolve([]);
    }
    if (sql.startsWith('DELETE FROM') && sql.includes('ns_notif_inbox')) {
      if (sql.includes('created_at_ms < $1')) {
        const cutoff = Number(params[0]);
        const limit = Number(params[1]);
        const out: NotificationsSqlRow[] = [];
        const sorted = [...state.inbox.entries()].sort(
          (a, b) => Number(a[1].created_at_ms) - Number(b[1].created_at_ms),
        );
        for (const [k, row] of sorted) {
          if (out.length >= limit) break;
          if (Number(row.created_at_ms) < cutoff) {
            state.inbox.delete(k);
            out.push({ id: row.id });
          }
        }
        return Promise.resolve(out);
      }
      const out: NotificationsSqlRow[] = [];
      for (const [k, row] of [...state.inbox.entries()]) {
        if (row.tenant_key === params[0] && row.recipient_key === params[1]) {
          state.inbox.delete(k);
          out.push({ id: row.id });
        }
      }
      return Promise.resolve(out);
    }

    // --- ACTION CLAIMS & LOCKS ---
    if (sql.includes('ns_notif_action_claims')) {
      if (sql.startsWith('SELECT')) {
        const row = state.actionClaims.get(
          `${params[0]}\0${params[1]}\0${params[2]}\0${params[3]}\0${params[4]}`,
        );
        return Promise.resolve(row ? [structuredClone(row)] : []);
      }
      if (sql.startsWith('INSERT INTO')) {
        const key = `${params[0]}\0${params[1]}\0${params[2]}\0${params[3]}\0${params[4]}`;
        state.actionClaims.set(key, {
          tenant_key: params[0],
          recipient_key: params[1],
          notification_id: params[2],
          action_id: params[3],
          action_idempotency_key: params[4],
          request_fingerprint: params[5],
          claim_token: params[6],
          state: 'pending',
          summary: null,
          lease_expires_at_ms: Number(params[7]),
          updated_at_ms: Number(params[8]),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('UPDATE')) {
        const row = state.actionClaims.get(
          `${params[0]}\0${params[1]}\0${params[2]}\0${params[3]}\0${params[4]}`,
        );
        if (row) {
          row.state = params[5];
          row.summary = params[6];
          row.lease_expires_at_ms = null;
          row.updated_at_ms = Number(params[7]);
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        if (sql.includes('updated_at_ms < $1')) {
          const cutoff = Number(params[0]);
          for (const [k, row] of [...state.actionClaims.entries()]) {
            if (Number(row.updated_at_ms) < cutoff) state.actionClaims.delete(k);
          }
        } else {
          for (const [k, row] of [...state.actionClaims.entries()]) {
            if (row.tenant_key === params[0] && row.recipient_key === params[1]) {
              state.actionClaims.delete(k);
            }
          }
        }
        return Promise.resolve([]);
      }
    }
    if (sql.includes('ns_notif_action_locks')) {
      if (sql.startsWith('SELECT')) {
        const row = state.actionLocks.get(`${params[0]}\0${params[1]}\0${params[2]}\0${params[3]}`);
        return Promise.resolve(row ? [structuredClone(row)] : []);
      }
      if (sql.startsWith('INSERT INTO')) {
        const key = `${params[0]}\0${params[1]}\0${params[2]}\0${params[3]}`;
        state.actionLocks.set(key, {
          tenant_key: params[0],
          recipient_key: params[1],
          notification_id: params[2],
          action_id: params[3],
          claim_token: params[4],
          action_idempotency_key: params[5],
          lease_expires_at_ms: Number(params[6]),
          settled: false,
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('UPDATE')) {
        const row = state.actionLocks.get(`${params[0]}\0${params[1]}\0${params[2]}\0${params[3]}`);
        if (row) {
          row.settled = true;
          row.lease_expires_at_ms = Number(params[4]);
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        for (const [k, row] of [...state.actionLocks.entries()]) {
          if (row.tenant_key === params[0] && row.recipient_key === params[1]) {
            state.actionLocks.delete(k);
          }
        }
        return Promise.resolve([]);
      }
    }

    // --- ENDPOINTS & BINDINGS ---
    if (
      sql.includes('INNER JOIN') && sql.includes('ns_notif_bindings') &&
      sql.includes('ns_notif_endpoints')
    ) {
      const results: NotificationsSqlRow[] = [];
      for (const b of state.bindings.values()) {
        if (b.tenant_key !== params[0] || b.status !== 'active') continue;
        if (sql.includes("b.owner_type = 'principal'")) {
          if (b.owner_type !== 'principal' || b.owner_principal_id !== params[1]) continue;
        } else {
          if (
            b.owner_type !== 'capability' ||
            b.owner_capability_scope !== params[1] ||
            b.owner_grant_id !== params[2]
          ) {
            continue;
          }
        }
        const ep = state.endpoints.get(`${b.tenant_key}\0${b.endpoint_id}`);
        if (!ep) continue;
        if (
          sql.includes('e.generation = b.endpoint_generation') &&
          (Number(ep.generation) !== Number(b.endpoint_generation) ||
            (ep.status !== 'active' && ep.status !== 'probation'))
        ) {
          continue;
        }
        results.push({ b_dto: structuredClone(b.dto), e_dto: structuredClone(ep.dto) });
      }
      return Promise.resolve(results);
    }
    if (sql.includes('ns_notif_endpoints')) {
      if (sql.startsWith('SELECT COUNT(*) AS cnt FROM')) {
        const matches = [...state.endpoints.values()].filter(
          (e) =>
            e.provider === params[0] &&
            e.credential_version === params[1] &&
            (e.status === 'active' || e.status === 'probation') &&
            (params.length < 3 || e.tenant_key === params[2]),
        );
        return Promise.resolve([{ cnt: String(matches.length) }]);
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('address_digest = $3')) {
        const found = [...state.endpoints.values()].find(
          (e) =>
            e.tenant_key === params[0] && e.provider === params[1] &&
            e.address_digest === params[2],
        );
        return Promise.resolve(found ? [{ dto: structuredClone(found.dto) }] : []);
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes("status = 'probation'")) {
        const found = [...state.endpoints.values()].filter(
          (e) =>
            e.provider === params[0] &&
            e.credential_version === params[1] &&
            e.status === 'probation' &&
            (params.length < 3 || e.tenant_key === params[2]),
        );
        return Promise.resolve(found.map((e) => ({ dto: structuredClone(e.dto) })));
      }
      if (sql.startsWith('SELECT dto FROM')) {
        const found = state.endpoints.get(`${params[0]}\0${params[1]}`);
        return Promise.resolve(found ? [{ dto: structuredClone(found.dto) }] : []);
      }
      if (sql.startsWith('INSERT INTO')) {
        state.endpoints.set(`${params[0]}\0${params[1]}`, {
          tenant_key: params[0],
          id: params[1],
          provider: params[2],
          address_digest: params[3],
          generation: Number(params[4]),
          credential_version: params[5],
          status: params[6],
          updated_at_ms: Number(params[7]),
          dto: JSON.parse(String(params[8])),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('UPDATE')) {
        const ep = state.endpoints.get(`${params[0]}\0${params[1]}`);
        if (ep) {
          if (sql.includes("SET status = 'active'")) {
            ep.status = 'active';
            ep.updated_at_ms = Number(params[2]);
            ep.dto = JSON.parse(String(params[3]));
          } else if (Number(ep.generation) === Number(params[5])) {
            ep.status = params[2];
            ep.updated_at_ms = Number(params[3]);
            ep.dto = JSON.parse(String(params[4]));
          }
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        state.endpoints.delete(`${params[0]}\0${params[1]}`);
        return Promise.resolve([]);
      }
    }
    if (sql.includes('ns_notif_bindings')) {
      if (sql.startsWith('SELECT COUNT(*) AS cnt FROM')) {
        const matches = [...state.bindings.values()].filter((b) => {
          if (b.tenant_key !== params[0] || b.endpoint_id !== params[1]) return false;
          if (sql.includes('endpoint_generation = $3')) {
            return Number(b.endpoint_generation) === Number(params[2]) && b.status === 'active';
          }
          return true;
        });
        return Promise.resolve([{ cnt: String(matches.length) }]);
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('endpoint_generation < $3')) {
        const matches = [...state.bindings.values()].filter(
          (b) =>
            b.tenant_key === params[0] &&
            b.endpoint_id === params[1] &&
            b.status === 'active' &&
            Number(b.endpoint_generation) < Number(params[2]),
        );
        return Promise.resolve(matches.map((b) => ({ dto: structuredClone(b.dto) })));
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('endpoint_generation = $3')) {
        const matches = [...state.bindings.values()].filter(
          (b) =>
            b.tenant_key === params[0] &&
            b.endpoint_id === params[1] &&
            Number(b.endpoint_generation) === Number(params[2]) &&
            b.status === 'active',
        );
        return Promise.resolve(matches.map((b) => ({ dto: structuredClone(b.dto) })));
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('owner_session_id = $2')) {
        const matches = [...state.bindings.values()].filter(
          (b) =>
            b.tenant_key === params[0] && b.owner_session_id === params[1] && b.status === 'active',
        );
        return Promise.resolve(matches.map((b) => ({ dto: structuredClone(b.dto) })));
      }
      if (sql.startsWith('SELECT dto FROM')) {
        const b = state.bindings.get(`${params[0]}\0${params[1]}`);
        if (!b) return Promise.resolve([]);
        if (sql.includes("AND status = 'active'") && b.status !== 'active') {
          return Promise.resolve([]);
        }
        return Promise.resolve([{ dto: structuredClone(b.dto) }]);
      }
      if (sql.startsWith('INSERT INTO')) {
        state.bindings.set(`${params[0]}\0${params[1]}`, {
          tenant_key: params[0],
          id: params[1],
          version: Number(params[2]),
          endpoint_id: params[3],
          endpoint_generation: Number(params[4]),
          owner_type: params[5],
          owner_principal_id: params[6],
          owner_session_id: params[7],
          owner_capability_scope: params[8],
          owner_grant_id: params[9],
          device_id: params[10],
          status: params[11],
          updated_at_ms: Number(params[12]),
          dto: JSON.parse(String(params[13])),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('UPDATE')) {
        const b = state.bindings.get(`${params[0]}\0${params[1]}`);
        if (b) {
          b.version = Number(params[2]);
          if (sql.includes("status = 'invalidated'")) b.status = 'invalidated';
          else if (sql.includes("status = 'revoked'")) b.status = 'revoked';
          b.updated_at_ms = Number(params[3]);
          b.dto = JSON.parse(String(params[4]));
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        const out: NotificationsSqlRow[] = [];
        for (const [k, b] of [...state.bindings.entries()]) {
          if (b.tenant_key !== params[0]) continue;
          const match = sql.includes("owner_type = 'principal'")
            ? b.owner_type === 'principal' && b.owner_principal_id === params[1]
            : b.owner_type === 'capability' &&
              b.owner_capability_scope === params[1] &&
              b.owner_grant_id === params[2];
          if (match) {
            state.bindings.delete(k);
            out.push({ endpoint_id: b.endpoint_id });
          }
        }
        return Promise.resolve(out);
      }
    }

    // --- TOPICS ---
    if (sql.includes('ns_notif_topic_subscribers')) {
      if (sql.startsWith('INSERT INTO')) {
        state.topicSubscribers.set(`${params[0]}\0${params[1]}\0${params[2]}`, {
          tenant_key: params[0],
          topic_key: params[1],
          principal_id: params[2],
          subscribed_at_ms: Number(params[3]),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('SELECT principal_id FROM')) {
        let rows = [...state.topicSubscribers.values()].filter(
          (r) => r.tenant_key === params[0] && r.topic_key === params[1],
        );
        if (sql.includes('principal_id > $3')) {
          rows = rows.filter((r) => String(r.principal_id) > String(params[2]));
        }
        rows.sort((a, b) => String(a.principal_id).localeCompare(String(b.principal_id)));
        const limit = Number(params[params.length - 1]);
        return Promise.resolve(rows.slice(0, limit).map((r) => ({ principal_id: r.principal_id })));
      }
      if (sql.startsWith('DELETE FROM')) {
        const out: NotificationsSqlRow[] = [];
        for (const [k, r] of [...state.topicSubscribers.entries()]) {
          if (r.tenant_key !== params[0]) continue;
          if (sql.includes('topic_key = $2 AND principal_id = $3')) {
            if (r.topic_key === params[1] && r.principal_id === params[2]) {
              state.topicSubscribers.delete(k);
            }
          } else if (sql.includes('topic_key = $2')) {
            if (r.topic_key === params[1]) state.topicSubscribers.delete(k);
          } else if (sql.includes('principal_id = $2')) {
            if (r.principal_id === params[1]) {
              state.topicSubscribers.delete(k);
              out.push({ topic_key: r.topic_key });
            }
          }
        }
        return Promise.resolve(out);
      }
    }
    if (sql.includes('ns_notif_topics')) {
      if (sql.startsWith('INSERT INTO')) {
        state.topics.set(`${params[0]}\0${params[1]}`, {
          tenant_key: params[0],
          topic_key: params[1],
          label: params[2],
          updated_at_ms: Number(params[3]),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        state.topics.delete(`${params[0]}\0${params[1]}`);
        return Promise.resolve([]);
      }
    }

    // --- PREFERENCES ---
    if (sql.includes('ns_notif_preferences')) {
      if (sql.startsWith('SELECT dto FROM')) {
        const row = state.preferences.get(`${params[0]}\0${params[1]}`);
        return Promise.resolve(row ? [{ dto: structuredClone(row.dto) }] : []);
      }
      if (sql.startsWith('INSERT INTO')) {
        state.preferences.set(`${params[0]}\0${params[1]}`, {
          tenant_key: params[0],
          recipient_key: params[1],
          version: Number(params[2]),
          updated_at_ms: Number(params[3]),
          dto: JSON.parse(String(params[4])),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        state.preferences.delete(`${params[0]}\0${params[1]}`);
        return Promise.resolve([]);
      }
    }

    // --- OUTBOX INTENTS ---
    if (sql.includes('ns_notif_outbox_intents')) {
      if (sql.startsWith('INSERT INTO')) {
        const key = String(params[0]);
        if (sql.includes('DO NOTHING') && state.outboxIntents.has(key)) return Promise.resolve([]);
        state.outboxIntents.set(key, {
          delivery_id: params[0],
          tenant_key: params[1],
          notification_id: params[2],
          channel: params[3],
          recipient_key: params[4],
          binding_id: params[5],
          status: params[6],
          attempt_version: Number(params[7]),
          attempt_count: Number(params[8]),
          retry_budget_used: Number(params[9]),
          audit_recipient_digest: params[10],
          lease_token: params[11],
          lease_expires_at_ms: params[12] === null ? null : Number(params[12]),
          next_attempt_at_ms: Number(params[13]),
          updated_at_ms: Number(params[14]),
          dto: JSON.parse(String(params[15])),
        });
        return Promise.resolve([]);
      }
      if (
        sql.startsWith('SELECT dto FROM') &&
        sql.includes("status IN ('pending', 'deferred') AND next_attempt_at_ms <= $1")
      ) {
        const nowMs = Number(params[0]);
        const limit = Number(params[1]);
        const due = [...state.outboxIntents.values()]
          .filter((r) =>
            ((r.status === 'pending' || r.status === 'deferred') &&
              Number(r.next_attempt_at_ms) <= nowMs) ||
            (r.status === 'leased' &&
              r.lease_expires_at_ms !== null &&
              Number(r.lease_expires_at_ms) <= nowMs)
          )
          .sort(
            (a, b) =>
              Number(a.next_attempt_at_ms) - Number(b.next_attempt_at_ms) ||
              String(a.delivery_id).localeCompare(String(b.delivery_id)),
          )
          .slice(0, limit);
        return Promise.resolve(due.map((r) => ({ dto: structuredClone(r.dto) })));
      }
      if (
        sql.startsWith('SELECT dto FROM') &&
        sql.includes("status = 'sending' AND lease_expires_at_ms")
      ) {
        const nowMs = Number(params[0]);
        const limit = Number(params[1]);
        const expired = [...state.outboxIntents.values()]
          .filter(
            (r) =>
              r.status === 'sending' &&
              r.lease_expires_at_ms !== null &&
              Number(r.lease_expires_at_ms) <= nowMs,
          )
          .slice(0, limit);
        return Promise.resolve(expired.map((r) => ({ dto: structuredClone(r.dto) })));
      }
      if (
        sql.startsWith('SELECT dto FROM') && sql.includes("status = 'leased' AND lease_token = $2")
      ) {
        const row = state.outboxIntents.get(String(params[0]));
        if (
          row &&
          row.status === 'leased' &&
          row.lease_token === params[1] &&
          Number(row.attempt_version) === Number(params[2])
        ) {
          return Promise.resolve([{ dto: structuredClone(row.dto) }]);
        }
        return Promise.resolve([]);
      }
      if (
        sql.startsWith('SELECT dto FROM') &&
        sql.includes('lease_token = $2 AND attempt_version = $3')
      ) {
        const row = state.outboxIntents.get(String(params[0]));
        if (
          row &&
          row.lease_token === params[1] &&
          Number(row.attempt_version) === Number(params[2])
        ) {
          return Promise.resolve([{ dto: structuredClone(row.dto) }]);
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('notification_id = $2')) {
        const matches = [...state.outboxIntents.values()].filter(
          (r) =>
            r.tenant_key === params[0] &&
            r.notification_id === params[1] &&
            (r.status === 'pending' || r.status === 'deferred'),
        );
        return Promise.resolve(matches.map((r) => ({ dto: structuredClone(r.dto) })));
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('binding_id = $2')) {
        const matches = [...state.outboxIntents.values()].filter(
          (r) =>
            r.tenant_key === params[0] &&
            r.binding_id === params[1] &&
            (r.status === 'pending' || r.status === 'deferred'),
        );
        return Promise.resolve(matches.map((r) => ({ dto: structuredClone(r.dto) })));
      }
      if (sql.startsWith('UPDATE')) {
        const row = state.outboxIntents.get(String(params[0]));
        if (!row) return Promise.resolve([]);
        if (sql.includes("SET status = 'leased'")) {
          row.status = 'leased';
          row.attempt_version = Number(params[1]);
          row.lease_token = params[2];
          row.lease_expires_at_ms = Number(params[3]);
          row.updated_at_ms = Number(params[4]);
          row.dto = JSON.parse(String(params[5]));
        } else if (sql.includes("SET status = 'sending'")) {
          row.status = 'sending';
          row.attempt_version = Number(params[1]);
          row.attempt_count = Number(params[2]);
          row.updated_at_ms = Number(params[3]);
          row.dto = JSON.parse(String(params[4]));
        } else if (sql.includes("SET status = 'ambiguous'")) {
          row.status = 'ambiguous';
          row.attempt_version = Number(params[1]);
          row.lease_token = null;
          row.lease_expires_at_ms = null;
          row.updated_at_ms = Number(params[2]);
          row.dto = JSON.parse(String(params[3]));
        } else if (sql.includes("SET status = 'terminal'")) {
          row.status = 'terminal';
          row.attempt_version = Number(params[1]);
          row.dto = JSON.parse(String(params[2]));
        } else if (sql.includes('retry_budget_used = $4')) {
          row.status = params[1];
          row.attempt_version = Number(params[2]);
          row.retry_budget_used = Number(params[3]);
          row.lease_token = null;
          row.lease_expires_at_ms = null;
          row.next_attempt_at_ms = Number(params[4]);
          row.updated_at_ms = Number(params[5]);
          row.dto = JSON.parse(String(params[6]));
        } else {
          row.status = params[1];
          row.attempt_version = Number(params[2]);
          row.lease_token = null;
          row.lease_expires_at_ms = null;
          row.next_attempt_at_ms = Number(params[3]);
          row.updated_at_ms = Number(params[4]);
          row.dto = JSON.parse(String(params[5]));
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        const cutoff = Number(params[0]);
        for (const [k, r] of [...state.outboxIntents.entries()]) {
          if (
            (r.status === 'accepted' || r.status === 'terminal' || r.status === 'ambiguous') &&
            Number(r.updated_at_ms) < cutoff
          ) {
            state.outboxIntents.delete(k);
          }
        }
        return Promise.resolve([]);
      }
    }

    // --- FANOUT TASKS ---
    if (sql.includes('ns_notif_fanout_tasks')) {
      if (sql.startsWith('INSERT INTO')) {
        const key = String(params[0]);
        if (sql.includes('DO NOTHING') && state.fanoutTasks.has(key)) return Promise.resolve([]);
        state.fanoutTasks.set(key, {
          task_id: params[0],
          tenant_key: params[1],
          status: params[2],
          version: Number(params[3]),
          lease_token: params[4],
          lease_expires_at_ms: params[5] === null ? null : Number(params[5]),
          updated_at_ms: Number(params[6]),
          dto: JSON.parse(String(params[7])),
        });
        return Promise.resolve([]);
      }
      if (sql.startsWith('SELECT dto FROM') && sql.includes('task_id = $1')) {
        const row = state.fanoutTasks.get(String(params[0]));
        return Promise.resolve(row ? [{ dto: structuredClone(row.dto) }] : []);
      }
      if (sql.startsWith('SELECT dto FROM')) {
        const hasLeaseFilter = sql.includes('lease_expires_at_ms <= $1');
        const nowMs = hasLeaseFilter ? Number(params[0]) : 0;
        const limit = Number(params[hasLeaseFilter ? 1 : 0]);
        const rows = [...state.fanoutTasks.values()]
          .filter(
            (r) =>
              r.status === 'pending' &&
              (!hasLeaseFilter ||
                r.lease_expires_at_ms === null ||
                Number(r.lease_expires_at_ms) <= nowMs),
          )
          .slice(0, limit);
        return Promise.resolve(rows.map((r) => ({ dto: structuredClone(r.dto) })));
      }
      if (sql.startsWith('UPDATE')) {
        const row = state.fanoutTasks.get(String(params[0]));
        if (row) {
          if (sql.includes('SET version = $2, lease_token = $3')) {
            row.version = Number(params[1]);
            row.lease_token = params[2];
            row.lease_expires_at_ms = Number(params[3]);
            row.updated_at_ms = Number(params[4]);
            row.dto = JSON.parse(String(params[5]));
          } else {
            row.status = params[1];
            row.version = Number(params[2]);
            row.lease_token = null;
            row.lease_expires_at_ms = null;
            row.updated_at_ms = Number(params[3]);
            row.dto = JSON.parse(String(params[4]));
          }
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('DELETE FROM')) {
        const cutoff = Number(params[0]);
        for (const [k, r] of [...state.fanoutTasks.entries()]) {
          if (
            (r.status === 'completed' || r.status === 'expired') &&
            Number(r.updated_at_ms) < cutoff
          ) {
            state.fanoutTasks.delete(k);
          }
        }
        return Promise.resolve([]);
      }
    }

    // --- LEDGER ---
    if (sql.includes('ns_notif_ledger')) {
      if (sql.startsWith('INSERT INTO')) {
        const key = String(params[0]);
        if (!state.ledger.has(key)) {
          state.ledger.set(key, {
            id: params[0],
            tenant_key: params[1],
            notification_id: params[2],
            channel: params[3],
            provider: params[4],
            outcome_status: params[5],
            recorded_at_ms: Number(params[6]),
            dto: JSON.parse(String(params[7])),
          });
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith('SELECT recorded_at_ms FROM')) {
        const row = state.ledger.get(String(params[0]));
        return Promise.resolve(row ? [{ recorded_at_ms: String(row.recorded_at_ms) }] : []);
      }
      if (sql.startsWith('SELECT dto FROM')) {
        let rows = [...state.ledger.values()];
        const condMatches = [
          ...sql.matchAll(
            /(tenant_key|notification_id|channel|provider|outcome_status) = \$(\d+)/g,
          ),
        ];
        for (const m of condMatches) {
          const col = m[1];
          const val = params[Number(m[2]) - 1];
          rows = rows.filter((r) => r[col] === val);
        }
        const cursorMatch = sql.match(
          /recorded_at_ms < \$(\d+) OR \(recorded_at_ms = \$\1 AND id < \$(\d+)\)/,
        );
        if (cursorMatch) {
          const curMs = Number(params[Number(cursorMatch[1]) - 1]);
          const curId = String(params[Number(cursorMatch[2]) - 1]);
          rows = rows.filter(
            (r) =>
              Number(r.recorded_at_ms) < curMs ||
              (Number(r.recorded_at_ms) === curMs && String(r.id) < curId),
          );
        }
        rows.sort(
          (a, b) =>
            Number(b.recorded_at_ms) - Number(a.recorded_at_ms) ||
            String(b.id).localeCompare(String(a.id)),
        );
        const limit = Number(params[params.length - 1]);
        return Promise.resolve(rows.slice(0, limit).map((r) => ({ dto: structuredClone(r.dto) })));
      }
      if (sql.startsWith('DELETE FROM')) {
        const cutoff = Number(params[0]);
        const limit = Number(params[1]);
        const out: NotificationsSqlRow[] = [];
        const sorted = [...state.ledger.entries()].sort(
          (a, b) => Number(a[1].recorded_at_ms) - Number(b[1].recorded_at_ms),
        );
        for (const [k, r] of sorted) {
          if (out.length >= limit) break;
          if (Number(r.recorded_at_ms) < cutoff) {
            state.ledger.delete(k);
            out.push({ id: r.id });
          }
        }
        return Promise.resolve(out);
      }
    }

    throw new Error(`Unhandled SQL in fake Postgres harness: ${sql}`);
  };

  const makeTxView = (): NotificationsSqlClient => ({
    query: <T extends NotificationsSqlRow = NotificationsSqlRow>(
      stmt: string,
      params?: readonly NotificationsSqlParameter[],
    ) => execute(stmt, params) as Promise<readonly T[]>,
  });

  const client: NotificationsSqlClient = {
    query: <T extends NotificationsSqlRow = NotificationsSqlRow>(
      stmt: string,
      params?: readonly NotificationsSqlParameter[],
    ) => execute(stmt, params) as Promise<readonly T[]>,
    begin: async <T>(work: (tx: NotificationsSqlClient) => Promise<T>): Promise<T> => {
      state.beginCalls += 1;
      const snap = cloneState(state);
      try {
        return await work(makeTxView());
      } catch (err) {
        restoreState(state, snap);
        throw err;
      }
    },
  };

  return { state, client, makeTxView };
}

Deno.test('#2902: PostgreSQL DDL builder validates identifiers and ensurePostgresNotificationSchema runs all statements', async () => {
  assertThrows(
    () => resolvePostgresNotificationTables({ schema: 'public; DROP TABLE users;--' }),
    RangeError,
  );
  assertThrows(
    () => resolvePostgresNotificationTables({ tablePrefix: '123bad' }),
    RangeError,
  );

  const tables = resolvePostgresNotificationTables({ schema: 'notif', tablePrefix: 'app_' });
  assertEquals(tables.inbox, '"notif"."app_inbox"');
  assertEquals(tables.outboxIntents, '"notif"."app_outbox_intents"');

  const stmts = buildNotificationsPostgresSchemaStatements({
    schema: 'notif',
    tablePrefix: 'app_',
  });
  assert(stmts.length >= 20);
  const fullSql = buildNotificationsPostgresSchemaSql({ schema: 'notif', tablePrefix: 'app_' });
  assert(fullSql.includes('CREATE TABLE IF NOT EXISTS "notif"."app_inbox"'));
  assert(fullSql.includes('CREATE TABLE IF NOT EXISTS "notif"."app_operations"'));

  const harness = createFakePostgresHarness();
  await ensurePostgresNotificationSchema(harness.client);
  assertEquals(
    harness.state.executedDdl.length,
    buildNotificationsPostgresSchemaStatements().length,
  );
});

Deno.test('#2902: createPostgresNotificationStores passes the canonical notification store conformance suite', async () => {
  const harness = createFakePostgresHarness();
  await ensurePostgresNotificationSchema(harness.client);
  const result = await verifyNotificationStoreConformance(() =>
    createPostgresNotificationStores(harness.client)
  );
  assertEquals(result.passed, 3);
});

Deno.test('#2902: PostgreSQL stores support full inbox, preferences CAS, topics, outbox lease fencing, ledger, and retention', async () => {
  const harness = createFakePostgresHarness();
  const stores = createPostgresNotificationStores(harness.client);
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u1', recipientKey: 'rec-u1' };

  // Inbox append, list, counts, read/unread/archive/unarchive/snooze/action claim & settle
  await stores.inbox.append({
    id: 'n1',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'invoice.due',
    category: 'billing',
    severity: 'warning',
    title: 'Invoice 1',
    payload: { id: 'inv-1' },
    actions: [{ id: 'pay', label: 'Pay', style: 'primary', state: 'idle' }],
    deliveredChannels: ['in_app'],
    createdAt: clock.now(),
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: clock.now(),
  });
  await stores.inbox.append({
    id: 'n2',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'invoice.due',
    category: 'billing',
    severity: 'info',
    title: 'Invoice 2',
    payload: { id: 'inv-2' },
    deliveredChannels: ['in_app'],
    createdAt: clock.advance({ seconds: 10 }),
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: clock.now(),
  });

  const page1 = await stores.inbox.list({
    scope,
    tab: 'all',
    limit: 1,
    includeCounts: true,
    now: clock.now(),
  });
  assertEquals(page1.items.map((i) => i.id), ['n2']);
  assertEquals(page1.counts, { all: 2, unread: 2, snoozed: 0, archived: 0 });
  assert(page1.nextCursor !== null);

  const page2 = await stores.inbox.list({
    scope,
    tab: 'all',
    cursor: page1.nextCursor,
    limit: 5,
    now: clock.now(),
  });
  assertEquals(page2.items.map((i) => i.id), ['n1']);
  assertEquals(page2.nextCursor, null);

  assertEquals(await stores.inbox.markRead(scope, ['n1'], clock.advance({ seconds: 1 })), 1);
  assertEquals((await stores.inbox.getCounts(scope)).unread, 1);
  assertEquals(await stores.inbox.markAllRead(scope, clock.advance({ seconds: 1 })), 1);
  assertEquals((await stores.inbox.getCounts(scope)).unread, 0);
  assertEquals(await stores.inbox.markUnread(scope, ['n1'], clock.advance({ seconds: 1 })), 1);

  const claimedAction = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'n1',
    actionId: 'pay',
    actionIdempotencyKey: 'act-1',
    requestFingerprint: 'fp-pay',
    expectedContractVersion: 1,
    now: clock.now(),
  });
  assertEquals(claimedAction.status, 'claimed');
  if (claimedAction.status === 'claimed') {
    const settled = await stores.inbox.settleActionInvocation({
      scope,
      notificationId: 'n1',
      actionId: 'pay',
      actionIdempotencyKey: 'act-1',
      claimToken: claimedAction.claimToken,
      state: 'completed',
      summary: 'Paid',
      now: clock.advance({ seconds: 1 }),
    });
    assertEquals(settled?.actions?.[0]?.state, 'completed');
    assertEquals(settled?.actions?.[0]?.resultSummary, 'Paid');
  }

  // Preferences CAS
  const p1 = await stores.preferences.updatePreferences(
    scope,
    { globalMuted: true },
    0,
    clock.now(),
  );
  assert(p1.ok);
  assertEquals(p1.document.version, 1);
  const pConflict = await stores.preferences.updatePreferences(
    scope,
    { globalMuted: false },
    0,
    clock.now(),
  );
  assertEquals(pConflict.ok, false);

  // Topics cursor pagination
  await stores.topics.upsertTopic({ tenantKey: DEFAULT_TENANT_KEY, topicKey: 'ops' }, clock.now());
  await stores.topics.subscribe(
    DEFAULT_TENANT_KEY,
    'ops',
    { type: 'principal', principalId: 'p1' },
    clock.now(),
  );
  await stores.topics.subscribe(
    DEFAULT_TENANT_KEY,
    'ops',
    { type: 'principal', principalId: 'p2' },
    clock.now(),
  );
  const subPage1 = await stores.topics.listSubscribers(DEFAULT_TENANT_KEY, 'ops', null, 1);
  assertEquals(subPage1.subscribers.map((s) => s.principalId), ['p1']);
  const subPage2 = await stores.topics.listSubscribers(
    DEFAULT_TENANT_KEY,
    'ops',
    subPage1.nextCursor,
    5,
  );
  assertEquals(subPage2.subscribers.map((s) => s.principalId), ['p2']);

  // Outbox lease -> sending -> settle + reapAbandonedSendingIntents
  await stores.outbox.enqueueIntents([
    {
      deliveryId: 'dlv-1',
      notificationId: 'n1',
      idempotencyKey: 'k1',
      tenantKey: DEFAULT_TENANT_KEY,
      bindingId: 'bnd-1',
      bindingVersion: 1,
      endpointId: 'ep-1',
      endpointGeneration: 1,
      provider: 'webpush',
      credentialVersion: 'v1',
      payload: { mode: 'standard', title: 'Hi' },
      urgency: 'normal',
      expiresAt: clock.now().add({ hours: 1 }),
      respectQuietHours: true,
      respectTenantSchedule: false,
      deferOutsideWindow: false,
      allowAmbiguousRetry: false,
      transitSkewAllowanceSeconds: 0,
      status: 'pending',
      attemptVersion: 1,
      attemptCount: 0,
      maxAttempts: 3,
      nextAttemptAt: clock.now(),
      createdAt: clock.now(),
      updatedAt: clock.now(),
    },
  ]);
  const due = await stores.outbox.claimDueIntents(clock.now(), 10, 30_000);
  assertEquals(due.length, 1);
  const sending = await stores.outbox.markIntentSending(
    'dlv-1',
    due[0].leaseToken!,
    due[0].attemptVersion,
    clock.now(),
  );
  assert(sending.ok);
  const reaped = await stores.outbox.reapAbandonedSendingIntents(
    clock.advance({ seconds: 45 }),
    10,
  );
  assertEquals(reaped.length, 1);
  assertEquals(reaped[0].status, 'ambiguous');

  // Ledger append + filter + cursor pagination + retention
  await stores.ledger.appendAttempt({
    id: 'led-1',
    deliveryId: 'dlv-1',
    tenantKey: DEFAULT_TENANT_KEY,
    notificationId: 'n1',
    recipientDigest: 'dig-u1',
    channel: 'push',
    provider: 'webpush',
    attemptNumber: 1,
    outcomeStatus: 'accepted',
    recordedAt: clock.now(),
  });
  await stores.ledger.appendAttempt({
    id: 'led-2',
    deliveryId: 'dlv-2',
    tenantKey: DEFAULT_TENANT_KEY,
    notificationId: 'n2',
    recipientDigest: 'dig-u1',
    channel: 'push',
    provider: 'webpush',
    attemptNumber: 1,
    outcomeStatus: 'transient_error',
    recordedAt: clock.advance({ seconds: 5 }),
  });
  const lPage = await stores.ledger.listAttempts({ tenantKey: DEFAULT_TENANT_KEY, limit: 1 });
  assertEquals(lPage.entries.map((e) => e.id), ['led-2']);
  const lPage2 = await stores.ledger.listAttempts({
    tenantKey: DEFAULT_TENANT_KEY,
    cursor: lPage.nextCursor,
    limit: 5,
  });
  assertEquals(lPage2.entries.map((e) => e.id), ['led-1']);
  assertEquals(await stores.ledger.deleteByRetention(clock.advance({ hours: 1 }), 10), 2);
});

Deno.test('#2902: withTransactionClient joins an active host transaction atomically and rolls back together on failure', async () => {
  const harness = createFakePostgresHarness();
  const rootStores = createPostgresNotificationStores(harness.client);
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');

  const contract = defineNotificationContract({
    version: 1,
    categories: { billing: { label: 'Billing', defaultChannels: ['in_app'] as const } },
    kinds: [
      defineNotificationKind({
        kind: 'invoice.paid' as const,
        category: 'billing' as const,
        severity: 'info',
        payload: z.object({ invoiceId: z.string() }),
      }),
    ],
  });
  const projections = defineNotificationProjections(contract, {
    'invoice.paid': {
      inApp: (p) => ({ title: `Paid ${p.invoiceId}` }),
    },
  });

  // Rollback inside host transaction must roll back BOTH the host work and the notification write
  const beginCallsBefore = harness.state.beginCalls;
  await assertRejects(
    async () => {
      await harness.client.begin!(async (tx) => {
        const txStores = rootStores.withTransactionClient(tx);
        const gateway = createNotificationGateway({
          contract,
          projections,
          stores: txStores,
          providers: [],
          clock,
          appOrigin: 'https://app.example.test',
        });
        const res = await gateway.send({
          kind: 'invoice.paid',
          idempotencyKey: 'tx-rollback-1',
          recipient: { type: 'principal', principalId: 'u-tx' },
          payload: { invoiceId: 'INV-RB' },
        });
        assertEquals(res.status, 'committed');
        throw new Error('domain_write_failed');
      });
    },
    Error,
    'domain_write_failed',
  );

  // Only the outer host transaction called begin(); nested gateway send joined without starting a new BEGIN
  assertEquals(harness.state.beginCalls - beginCallsBefore, 1);
  assertEquals(harness.state.inbox.size, 0, 'Rolled-back host tx must leave zero inbox rows');
  assertEquals(harness.state.operations.size, 0, 'Rolled-back host tx must leave zero op rows');

  // Committed host transaction commits the notification atomically
  await harness.client.begin!(async (tx) => {
    const txStores = rootStores.withTransactionClient(tx);
    const gateway = createNotificationGateway({
      contract,
      projections,
      stores: txStores,
      providers: [],
      clock,
      appOrigin: 'https://app.example.test',
    });
    const res = await gateway.send({
      kind: 'invoice.paid',
      idempotencyKey: 'tx-commit-1',
      recipient: { type: 'principal', principalId: 'u-tx' },
      payload: { invoiceId: 'INV-OK' },
    });
    assertEquals(res.status, 'committed');
  });
  assertEquals(harness.state.inbox.size, 1);
  assertEquals(harness.state.operations.size, 1);
});

Deno.test('#2902: adaptPgFastClient, adaptPrismaSqlClient, and adaptPgPoolClient adapt structural clients & tx handles', async () => {
  const seen: string[] = [];
  const pgFast = adaptPgFastClient({
    unsafe: <T extends NotificationsSqlRow>(stmt: string) => {
      seen.push(`pgfast:${stmt}`);
      return Promise.resolve([] as readonly T[]);
    },
    begin: (fn) =>
      fn({
        unsafe: <T extends NotificationsSqlRow>(stmt: string) => {
          seen.push(`pgfast-tx:${stmt}`);
          return Promise.resolve([] as readonly T[]);
        },
      }),
  });
  await pgFast.begin!((tx) => tx.query('SELECT 1'));

  const prisma = adaptPrismaSqlClient({
    $queryRawUnsafe: <T>(q: string) => {
      seen.push(`prisma:${q}`);
      return Promise.resolve([] as T);
    },
    $transaction: (fn) =>
      fn({
        $queryRawUnsafe: <T>(q: string) => {
          seen.push(`prisma-tx:${q}`);
          return Promise.resolve([] as T);
        },
      }),
  });
  await prisma.begin!((tx) => tx.query('SELECT 2'));

  const pgPool = adaptPgPoolClient({
    query: (text) => {
      seen.push(`pool:${text}`);
      return Promise.resolve({ rows: [] });
    },
    connect: () =>
      Promise.resolve({
        query: (text) => {
          seen.push(`pool-conn:${text}`);
          return Promise.resolve({ rows: [] });
        },
        release: () => {
          seen.push('pool-release');
        },
      }),
  });
  await pgPool.begin!((tx) => tx.query('SELECT 3'));

  assertEquals(seen, [
    'pgfast-tx:SELECT 1',
    'prisma-tx:SELECT 2',
    'pool-conn:BEGIN',
    'pool-conn:SELECT 3',
    'pool-conn:COMMIT',
    'pool-release',
  ]);
});

Deno.test('#2908: PostgreSQL archive cancels pending/deferred push intents in the same tx (with opt-out), and supports cancelPendingForNotification & lookupNotificationOperation', async () => {
  const harness = createFakePostgresHarness();
  const stores = createPostgresNotificationStores(harness.client);
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u-arch', recipientKey: 'rec-arch' };

  const makeIntent = (deliveryId: string, notificationId: string) => ({
    deliveryId,
    notificationId,
    idempotencyKey: `k-${notificationId}`,
    tenantKey: DEFAULT_TENANT_KEY,
    bindingId: 'bnd-1',
    bindingVersion: 1,
    endpointId: 'ep-1',
    endpointGeneration: 1,
    provider: 'webpush',
    credentialVersion: 'v1',
    payload: { mode: 'standard' as const, title: 'Alert' },
    urgency: 'normal' as const,
    expiresAt: clock.now().add({ hours: 1 }),
    respectQuietHours: true,
    respectTenantSchedule: false,
    deferOutsideWindow: false,
    allowAmbiguousRetry: false,
    transitSkewAllowanceSeconds: 0,
    status: 'pending' as const,
    attemptVersion: 1,
    attemptCount: 0,
    maxAttempts: 3,
    nextAttemptAt: clock.now(),
    createdAt: clock.now(),
    updatedAt: clock.now(),
  });

  await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-arch-1',
    tenantKey: DEFAULT_TENANT_KEY,
    recipientKey: scope.recipientKey,
    namespace: 'send',
    idempotencyKey: `${scope.recipientKey}:pg-arch-1`,
    requestFingerprint: 'fp-1',
    notificationId: 'ntf-pg-1',
    inboxItem: {
      id: 'ntf-pg-1',
      version: 1,
      tenantKey: scope.tenantKey,
      recipientKey: scope.recipientKey,
      principalId: scope.principalId,
      contractVersion: 1,
      kind: 'alert',
      category: 'general',
      severity: 'info',
      title: 'Archive me',
      payload: {},
      deliveredChannels: ['in_app', 'push'],
      createdAt: clock.now(),
      seenAt: null,
      readAt: null,
      archivedAt: null,
      snoozedUntil: null,
      updatedAt: clock.now(),
    },
    deliveryIntents: [makeIntent('dlv-pg-1', 'ntf-pg-1')],
    now: clock.now(),
  });

  const looked = await stores.unitOfWork.lookupNotificationOperation!(
    DEFAULT_TENANT_KEY,
    'send',
    `${scope.recipientKey}:pg-arch-1`,
  );
  assertEquals(looked, {
    notificationId: 'ntf-pg-1',
    requestFingerprint: 'fp-1',
    status: 'completed',
  });

  assertEquals(await stores.inbox.archive(scope, ['ntf-pg-1'], clock.advance({ seconds: 5 })), 1);
  assertEquals((await stores.outbox.claimDueIntents(clock.now(), 10, 30_000)).length, 0);

  await stores.inbox.append({
    id: 'ntf-pg-2',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'alert',
    category: 'general',
    severity: 'info',
    title: 'Opt out',
    payload: {},
    deliveredChannels: ['in_app', 'push'],
    createdAt: clock.now(),
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: clock.now(),
  });
  await stores.outbox.enqueueIntents([makeIntent('dlv-pg-2', 'ntf-pg-2')]);
  assertEquals(
    await stores.inbox.archive(scope, ['ntf-pg-2'], clock.advance({ seconds: 1 }), undefined, {
      cancelPendingPush: false,
    }),
    1,
  );
  assertEquals(
    await stores.outbox.cancelPendingForNotification!(DEFAULT_TENANT_KEY, 'ntf-pg-2'),
    1,
  );
  assertEquals((await stores.outbox.claimDueIntents(clock.now(), 10, 30_000)).length, 0);
});
