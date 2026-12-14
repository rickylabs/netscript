/**
 * Wire shapes of the six DevTools zones. Every field is JSON-serializable and every timestamp is
 * an ISO-8601 string. Every history is windowed, and `traceId` is always optional because a
 * telemetry join can be evicted.
 *
 * @module
 */

import type { ContributionProcedureReference } from './envelope.ts';
import type { ContributionIdentity } from './identity.ts';

/**
 * A bounded window of history rows. A truncated window must be disclosed in the UI.
 *
 * @example A truncated window discloses that more rows exist
 * ```ts
 * import type { DevToolsWindow } from '@netscript/devtools-core';
 *
 * const page: DevToolsWindow<{ readonly id: string }> = {
 *   rows: [{ id: 'a' }, { id: 'b' }],
 *   limit: 2,
 *   truncated: true,
 *   cursor: 'b',
 * };
 * console.log(page.truncated ? `first ${page.limit} rows` : 'all rows');
 * ```
 */
export interface DevToolsWindow<TRow> {
  /** The rows in this window. */
  readonly rows: readonly TRow[];
  /** Server-enforced page size actually applied. */
  readonly limit: number;
  /** `true` when rows were cut at `limit`. */
  readonly truncated: boolean;
  /** Opaque next-page cursor; absent on the last page. */
  readonly cursor?: string;
}

/**
 * `<namespace>:<kebab-name>` procedure id from a closed, generated vocabulary. Never a URL.
 *
 * @example A namespaced procedure id
 * ```ts
 * import type { DevToolsProcedureId } from '@netscript/devtools-core';
 *
 * const id: DevToolsProcedureId = 'workers:queue-depth';
 * console.log(id.split(':')[0]); // workers
 * ```
 */
export type DevToolsProcedureId = `${string}:${string}`;

/**
 * Handshake of the DevTools data protocol a contributed procedure speaks.
 *
 * @example The protocol handshake
 * ```ts
 * import type { DevToolsDataProtocol } from '@netscript/devtools-core';
 *
 * const protocol: DevToolsDataProtocol = { family: 'netscript.devtools-data', major: 1 };
 * console.log(protocol.family);
 * ```
 */
export interface DevToolsDataProtocol {
  /** Always `'netscript.devtools-data'`. */
  readonly family: 'netscript.devtools-data';
  /** Always `1` in this contract version. */
  readonly major: 1;
}

/**
 * A static reference to one contributed DevTools read procedure: a module and a named export,
 * never a serialized function. It is a request. The host approves it at generation, and an
 * unapproved reference exposes nothing.
 *
 * @example Request the crons queue snapshot
 * ```ts
 * import type { DevToolsProcedureReference } from '@netscript/devtools-core';
 *
 * const queueSnapshot: DevToolsProcedureReference = {
 *   protocol: { family: 'netscript.devtools-data', major: 1 },
 *   id: 'crons:queue-snapshot',
 *   module: '@acme/plugin-crons/devtools/procedures',
 *   export: 'queueSnapshotProcedure',
 *   kind: 'read',
 * };
 * console.log(queueSnapshot.id);
 * ```
 */
export interface DevToolsProcedureReference extends ContributionProcedureReference {
  /** The data protocol the procedure speaks. */
  readonly protocol: DevToolsDataProtocol;
  /** Procedure id, prefixed `<pluginId>:`; the generator rejects any other prefix. */
  readonly id: DevToolsProcedureId;
  /** Plugin-package module specifier that exports the procedure. */
  readonly module: string;
  /** Named export of the procedure binding in `module`. */
  readonly export: string;
  /** Procedure kind; v1 serves read procedures only. */
  readonly kind: 'read';
}

/**
 * Result of one host-invoked contributed read procedure.
 *
 * @example Read a procedure result
 * ```ts
 * import type { DevToolsProcedureResult } from '@netscript/devtools-core';
 *
 * function describe(result: DevToolsProcedureResult<number>): string {
 *   return result.ok ? `${result.value} items` : result.error.code;
 * }
 * console.log(describe({ ok: true, value: 3 })); // 3 items
 * console.log(describe({ ok: false, error: { code: 'unavailable', message: 'Queue offline' } }));
 * ```
 */
export type DevToolsProcedureResult<TOut> =
  | {
    /** Success discriminator. */
    readonly ok: true;
    /** The procedure's output. */
    readonly value: TOut;
  }
  | {
    /** Failure discriminator. */
    readonly ok: false;
    /** Stable machine-readable code and a bounded message. */
    readonly error: { readonly code: string; readonly message: string };
  };

/**
 * Data for `'workers.console/v1'`: declared jobs and the execution feed.
 *
 * @example Workers console data
 * ```ts
 * import type { WorkersConsoleData } from '@netscript/devtools-core';
 *
 * const data: WorkersConsoleData = {
 *   jobs: [{ jobId: 'send-email', schedule: '@hourly' }],
 *   executions: {
 *     rows: [{
 *       executionId: 'exec-1',
 *       jobId: 'send-email',
 *       status: 'succeeded',
 *       attempt: 1,
 *       startedAt: '2026-01-01T00:00:00Z',
 *     }],
 *     limit: 50,
 *     truncated: false,
 *   },
 * };
 * console.log(data.executions.rows[0].status); // succeeded
 * ```
 */
export interface WorkersConsoleData {
  /** Declared jobs, from the plugin's runtime registries. */
  readonly jobs: readonly {
    /** Job id. */
    readonly jobId: string;
    /** Declared schedule, verbatim from the registry. */
    readonly schedule?: string;
  }[];
  /** Recent executions. */
  readonly executions: DevToolsWindow<{
    /** Execution id. */
    readonly executionId: string;
    /** The job that ran. */
    readonly jobId: string;
    /** Execution status. */
    readonly status: 'running' | 'succeeded' | 'failed' | 'retrying';
    /** Attempt number, starting at 1. */
    readonly attempt: number;
    /** Start time. */
    readonly startedAt: string;
    /** End time, once finished. */
    readonly endedAt?: string;
    /** Correlation id; present means the row links to its flow. */
    readonly correlationId?: string;
    /** Trace id; present means the row links to the trace. */
    readonly traceId?: string;
  }>;
}

/**
 * Data for `'sagas.console/v1'`: saga instances, with `compensating` first-class.
 *
 * @example Sagas console data
 * ```ts
 * import type { SagasConsoleData } from '@netscript/devtools-core';
 *
 * const data: SagasConsoleData = {
 *   instances: {
 *     rows: [{
 *       instanceId: 'order-42',
 *       sagaId: 'checkout',
 *       state: 'awaiting-payment',
 *       status: 'active',
 *       startedAt: '2026-01-01T00:00:00Z',
 *       updatedAt: '2026-01-01T00:01:00Z',
 *     }],
 *     limit: 50,
 *     truncated: false,
 *   },
 * };
 * console.log(data.instances.rows[0].state); // awaiting-payment
 * ```
 */
export interface SagasConsoleData {
  /** Recent saga instances. */
  readonly instances: DevToolsWindow<{
    /** Instance id. */
    readonly instanceId: string;
    /** The saga definition. */
    readonly sagaId: string;
    /** Saga-defined state name. */
    readonly state: string;
    /** Instance status. */
    readonly status: 'active' | 'completed' | 'compensating' | 'failed';
    /** Start time. */
    readonly startedAt: string;
    /** Last update time. */
    readonly updatedAt: string;
    /** Correlation id, when known. */
    readonly correlationId?: string;
    /** Trace id, when not evicted. */
    readonly traceId?: string;
  }>;
}

/**
 * Data for `'triggers.console/v1'`: declared triggers and their firing history.
 *
 * @example Triggers console data
 * ```ts
 * import type { TriggersConsoleData } from '@netscript/devtools-core';
 *
 * const data: TriggersConsoleData = {
 *   triggers: [{ triggerId: 'nightly', kind: 'scheduled', enabled: true }],
 *   firings: {
 *     rows: [{ triggerId: 'nightly', firedAt: '2026-01-01T02:00:00Z', outcome: 'delivered' }],
 *     limit: 50,
 *     truncated: false,
 *   },
 * };
 * console.log(data.firings.rows.length); // 1
 * ```
 */
export interface TriggersConsoleData {
  /** Declared triggers. */
  readonly triggers: readonly {
    /** Trigger id. */
    readonly triggerId: string;
    /** Trigger kind: the three runtime kinds plus the three reserved kinds. */
    readonly kind: 'webhook' | 'file-watch' | 'scheduled' | 'queue' | 'stream' | 'manual';
    /** Whether the trigger is enabled. */
    readonly enabled: boolean;
    /** Next firing time, for `'scheduled'` triggers. */
    readonly nextFiringAt?: string;
  }[];
  /** Recent firings. */
  readonly firings: DevToolsWindow<{
    /** The trigger that fired. */
    readonly triggerId: string;
    /** Firing time. */
    readonly firedAt: string;
    /** Firing outcome. */
    readonly outcome: 'delivered' | 'misfired';
    /** Correlation id, when known. */
    readonly correlationId?: string;
    /** Trace id, when not evicted. */
    readonly traceId?: string;
  }>;
}

/**
 * Data for `'streams.console/v1'`: streams and per-subscriber deliveries.
 *
 * @example Streams console data
 * ```ts
 * import type { StreamsConsoleData } from '@netscript/devtools-core';
 *
 * const data: StreamsConsoleData = {
 *   streams: [{ streamId: 'orders', subscriberCount: 2 }],
 *   deliveries: {
 *     rows: [{
 *       streamId: 'orders',
 *       subscriber: 'billing',
 *       status: 'pending',
 *       at: '2026-01-01T00:00:00Z',
 *     }],
 *     limit: 50,
 *     truncated: false,
 *   },
 * };
 * console.log(data.streams[0].subscriberCount); // 2
 * ```
 */
export interface StreamsConsoleData {
  /** Declared streams. */
  readonly streams: readonly {
    /** Stream id. */
    readonly streamId: string;
    /** Number of subscribers. */
    readonly subscriberCount: number;
  }[];
  /** Recent deliveries. */
  readonly deliveries: DevToolsWindow<{
    /** The stream delivered from. */
    readonly streamId: string;
    /** The receiving subscriber. */
    readonly subscriber: string;
    /** Delivery status. */
    readonly status: 'delivered' | 'pending' | 'failed';
    /** Delivery time. */
    readonly at: string;
    /** Correlation id, when known. */
    readonly correlationId?: string;
    /** Trace id, when not evicted. */
    readonly traceId?: string;
  }>;
}

/**
 * Data for `'notifications.console/v1'`: registered push providers, scoped circuit-breaker health,
 * and bounded redacted delivery ledger rows.
 *
 * @example Notifications console data
 * ```ts
 * import type { NotificationsConsoleData } from '@netscript/devtools-core';
 *
 * const data: NotificationsConsoleData = {
 *   providers: [{ provider: 'webpush', ok: true, activeEndpoints: 12 }],
 *   circuits: [{
 *     provider: 'webpush',
 *     credentialId: 'v1',
 *     relayOrigin: 'https://fcm.googleapis.com',
 *     state: 'closed',
 *     failureCount: 0,
 *   }],
 *   deliveries: {
 *     rows: [{
 *       deliveryId: 'dlv-1',
 *       notificationId: 'ntf-1',
 *       channel: 'push',
 *       provider: 'webpush',
 *       outcomeStatus: 'accepted',
 *       attemptNumber: 1,
 *       recordedAt: '2026-06-15T10:00:00Z',
 *     }],
 *     limit: 50,
 *     truncated: false,
 *   },
 * };
 * console.log(data.providers[0].provider); // webpush
 * ```
 */
export interface NotificationsConsoleData {
  /** Registered push providers and their active endpoint counts. */
  readonly providers: readonly {
    /** Provider identifier (e.g. `'webpush'`, `'fcm'`). */
    readonly provider: string;
    /** Whether provider configuration and credentials are healthy. */
    readonly ok: boolean;
    /** Number of active registered endpoints for this provider. */
    readonly activeEndpoints: number;
    /** Optional diagnostic detail when unhealthy. */
    readonly details?: string;
  }[];
  /** Scoped `(provider, credentialId, relayOrigin)` circuit-breaker snapshots. */
  readonly circuits: readonly {
    /** Provider identifier. */
    readonly provider: string;
    /** Credential version identifier. */
    readonly credentialId: string;
    /** Push relay origin. */
    readonly relayOrigin: string;
    /** Current circuit state. */
    readonly state: 'closed' | 'open' | 'half_open';
    /** Failure count inside the current sliding window. */
    readonly failureCount: number;
    /** Cooldown expiry ISO-8601 timestamp when open. */
    readonly cooldownUntil?: string;
  }[];
  /** Bounded redacted delivery ledger entries (never contains raw endpoints, tokens, or PII). */
  readonly deliveries: DevToolsWindow<{
    /** Delivery intent identifier. */
    readonly deliveryId: string;
    /** Owning notification identifier. */
    readonly notificationId: string;
    /** Delivery channel. */
    readonly channel: 'in_app' | 'push' | 'email' | 'sms';
    /** Provider identifier for push deliveries. */
    readonly provider?: string;
    /** Push relay origin for push deliveries. */
    readonly relayOrigin?: string;
    /** Standardized delivery outcome status. */
    readonly outcomeStatus: string;
    /** Redacted machine-readable reason code, if any. */
    readonly reasonCode?: string;
    /** HTTP status returned by relay, if any. */
    readonly httpStatus?: number;
    /** Attempt sequence number (1-based). */
    readonly attemptNumber: number;
    /** OpenTelemetry trace ID when available. */
    readonly traceId?: string;
    /** ISO-8601 UTC timestamp when recorded. */
    readonly recordedAt: string;
  }>;
}

/**
 * Data for `'plugin.detail/v1'`, scoped to the contributing plugin's `mountId`. A third-party
 * panel reads its own slice, never another plugin's.
 *
 * @example Plugin detail data
 * ```ts
 * import type { PluginDetailData } from '@netscript/devtools-core';
 *
 * const data: PluginDetailData = {
 *   identity: {
 *     packageName: '@netscript/plugin-workers',
 *     pluginKind: 'workers',
 *     installationId: 'workers',
 *     mountId: 'workers',
 *   },
 *   version: { installed: '0.0.10' },
 *   axes: [{ axis: 'jobs', consumed: true }],
 *   doctor: [{ name: 'registry', ok: true }],
 *   contributions: [{ fullyQualifiedId: 'workers/queue/v1', kind: 'panel', state: 'active' }],
 *   procedures: { 'workers:queue-depth': { ok: true, value: 3 } },
 * };
 * console.log(data.contributions[0].state); // active
 * ```
 */
export interface PluginDetailData {
  /** The plugin's identity quartet. */
  readonly identity: ContributionIdentity;
  /** Installed and latest known versions. */
  readonly version: {
    /** Installed version. */
    readonly installed: string;
    /** Latest published version, when known. */
    readonly latest?: string;
  };
  /** Contribution axes, including axes nothing consumes. */
  readonly axes: readonly {
    /** Axis name. */
    readonly axis: string;
    /** Whether a host consumes the axis. */
    readonly consumed: boolean;
  }[];
  /** The plugin's `plugin doctor` rows. */
  readonly doctor: readonly {
    /** Check name. */
    readonly name: string;
    /** Whether the check passed. */
    readonly ok: boolean;
    /** Check message. */
    readonly message?: string;
  }[];
  /** This plugin's DevTools contributions with their diagnosis state. */
  readonly contributions: readonly {
    /** `<mountId>/<id>/v<apiMajor>`. */
    readonly fullyQualifiedId: string;
    /** Contribution kind. */
    readonly kind: 'panel' | 'link';
    /** Lifecycle state. */
    readonly state: 'active' | 'quarantined' | 'excluded' | 'skipped';
    /** Diagnosis state name, when not `'active'`. */
    readonly diagnosis?: string;
  }[];
  /** Results of this plugin's own contributed read procedures, keyed by procedure id. */
  readonly procedures: Readonly<Record<DevToolsProcedureId, DevToolsProcedureResult<unknown>>>;
  /** Aspire resource name of the plugin's service, when it ships one. */
  readonly serviceResource?: string;
}

/**
 * Data for `'run.detail/v1'`, scoped to one run record.
 *
 * @example Run detail data
 * ```ts
 * import type { RunDetailData } from '@netscript/devtools-core';
 *
 * const data: RunDetailData = {
 *   runId: 'run-1',
 *   primitive: 'worker',
 *   entityId: 'send-email',
 *   status: 'failed',
 *   startedAt: '2026-01-01T00:00:00Z',
 *   attempts: [{ attempt: 1, startedAt: '2026-01-01T00:00:00Z', outcome: 'failed' }],
 * };
 * console.log(data.attempts.length); // 1
 * ```
 */
export interface RunDetailData {
  /** Run id. */
  readonly runId: string;
  /** The primitive that produced the run. */
  readonly primitive: 'worker' | 'saga' | 'trigger' | 'stream';
  /** The owning job, saga, trigger, or stream id. */
  readonly entityId: string;
  /** Run status. */
  readonly status: 'running' | 'succeeded' | 'failed' | 'compensating' | 'retrying';
  /** Start time. */
  readonly startedAt: string;
  /** End time, once finished. */
  readonly endedAt?: string;
  /** Every attempt, in order. */
  readonly attempts: readonly {
    /** Attempt number, starting at 1. */
    readonly attempt: number;
    /** Attempt start time. */
    readonly startedAt: string;
    /** Attempt outcome. */
    readonly outcome: 'succeeded' | 'failed' | 'retried';
    /** Trace id, when not evicted. */
    readonly traceId?: string;
    /** Span id, when not evicted. */
    readonly spanId?: string;
  }[];
  /** Correlation id; present means the run links to its flow. */
  readonly correlationId?: string;
}
