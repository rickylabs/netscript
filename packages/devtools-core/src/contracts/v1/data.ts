/**
 * Wire shapes of the six DevTools zones. Every field is JSON-serializable and every timestamp is
 * an ISO-8601 string. Every history is windowed, and `traceId` is always optional because a
 * telemetry join can be evicted.
 *
 * @module
 */

import type { ContributionIdentity } from './identity.ts';

/** A bounded window of history rows. A truncated window must be disclosed in the UI. */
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

/** `<namespace>:<kebab-name>` procedure id from a closed, generated vocabulary. Never a URL. */
export type DevToolsProcedureId = `${string}:${string}`;

/** Handshake of the DevTools data protocol a contributed procedure speaks. */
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
export interface DevToolsProcedureReference {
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

/** Result of one host-invoked contributed read procedure. */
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

/** Data for `'workers.console/v1'`: declared jobs and the execution feed. */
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

/** Data for `'sagas.console/v1'`: saga instances, with `compensating` first-class. */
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

/** Data for `'triggers.console/v1'`: declared triggers and their firing history. */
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

/** Data for `'streams.console/v1'`: streams and per-subscriber deliveries. */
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
 * Data for `'plugin.detail/v1'`, scoped to the contributing plugin's `mountId`. A third-party
 * panel reads its own slice, never another plugin's.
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

/** Data for `'run.detail/v1'`, scoped to one run record. */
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
