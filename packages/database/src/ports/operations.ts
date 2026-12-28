/**
 * Driver-independent inputs and results for database ports.
 *
 * @example
 * ```ts
 * import type { DbHealthReport } from '@netscript/database/ports/operations';
 * const report: DbHealthReport = { target: 'orders', healthy: true };
 * ```
 * @module
 */

// Keep the entry point ESM when Node strips the type declarations.
export {};

/** Inputs and results for the database ports. */
export declare namespace DbOperations {
  /** Connectivity result with a bounded failure code. */
  export type DbHealthReport =
    & {
      /** Probed target. */
      readonly target: string;
      /** Elapsed time in milliseconds. */
      readonly durationMs?: number;
    }
    & ({ readonly healthy: true } | {
      readonly healthy: false;
      readonly code: 'db.connection.unavailable' | 'db.connection.timeout';
    });

  /** Target-bound changes identified by the hash of the reviewed plan. */
  export interface ExecutableMigrationPlan {
    /** Configured database target. */
    readonly target: string;
    /** Spaces included in the plan. */
    readonly spaceIds: readonly string[];
    /** Fingerprint of the observed schema state. */
    readonly baselineDigest: string;
    /** Ordered migration identifiers and immutable content digests. */
    readonly migrations: readonly { readonly id: string; readonly digest: string }[];
    /** Migrations that run outside a transaction. Absent when there is none. */
    readonly withoutTransaction?: readonly string[];
    /** Digest over all other fields. */
    readonly digest: string;
  }

  /** Optional cancellation and separate approval for migration application. */
  export interface ApplyOptions {
    /** Approved plan digest when supplied by the deployment system. */
    readonly expectedDigest?: string;
    /** Signal requesting cancellation. */
    readonly signal?: AbortSignal;
  }

  /** Durable outcome of a successful apply operation. */
  export interface MigrationReceipt {
    /** Migrated target. */
    readonly target: string;
    /** Verified plan digest. */
    readonly planDigest: string;
    /** Identifiers of committed migrations in order. */
    readonly applied: readonly string[];
    /** Applied migrations whose index an earlier run had built. Absent when there is none. */
    readonly alreadyBuilt?: readonly string[];
  }

  /** Schema drift without catalog or SQL text. */
  export interface DriftReport {
    /** Inspected target. */
    readonly target: string;
    /** Spaces that differ from the expected state. Empty means no drift. */
    readonly changedSpaces: readonly string[];
  }

  /** Seed execution controls. */
  export interface SeedOptions {
    /** Cancel pending work. */
    readonly signal?: AbortSignal;
  }

  /** Seed job identifiers grouped by outcome. */
  export interface SeedReceipt {
    /** Seeded target. */
    readonly target: string;
    /** Jobs applied by this invocation. */
    readonly applied: readonly string[];
    /** Jobs already applied. */
    readonly skipped: readonly string[];
  }

  /** One durable subscription to a set of spaces. */
  export interface CdcSubscriptionSpec {
    /** Configured source target. */
    readonly target: string;
    /** Durable consumer identifier. */
    readonly subscriptionId: string;
    /** Subscribed spaces. */
    readonly spaceIds: readonly string[];
    /** Last durable checkpoint, when resuming. */
    readonly after?: string;
    /** Cancel delivery. */
    readonly signal?: AbortSignal;
  }

  /** One committed unit of ordered changes. */
  export interface CdcCommit {
    /** Opaque source position, stable across redelivery. */
    readonly checkpoint: string;
    /** Ordered space events. Validate payloads against the subscribed projection. */
    readonly changes: readonly {
      readonly space: string;
      readonly eventId: string;
      readonly payload: unknown;
    }[];
  }

  /** Consumer boundary for durable, at-least-once delivery. */
  export interface CdcDeliveryHandlers {
    /** Resolve only when all destinations have durably accepted this commit. Rejection prevents acknowledgement. */
    deliver(commit: CdcCommit): Promise<void>;
  }

  /** Lifecycle of a change subscription. */
  export interface CdcRunnerHandle extends AsyncDisposable {
    /** Stop intake and drain pending delivery without acknowledging failed work. */
    stop(): Promise<void>;
  }

  /** Aggregate measurements without statements, parameters or connection strings. */
  export interface QueryMetricsSnapshot {
    /** Number of attempted queries. */
    readonly queries: number;
    /** Number of failed queries. */
    readonly failures: number;
    /** Number of currently executing queries. */
    readonly inFlight: number;
    /** Cumulative elapsed milliseconds. */
    readonly durationMs: number;
  }
}

/** Connectivity result with a bounded failure code. */
export type DbHealthReport = DbOperations.DbHealthReport;
/** Target-bound changes identified by the hash of the reviewed plan. */
export type ExecutableMigrationPlan = DbOperations.ExecutableMigrationPlan;
/** Optional cancellation and separate approval for migration application. */
export type ApplyOptions = DbOperations.ApplyOptions;
/** Durable outcome of a successful apply operation. */
export type MigrationReceipt = DbOperations.MigrationReceipt;
/** Schema drift without catalog or SQL text. */
export type DriftReport = DbOperations.DriftReport;
/** Seed execution controls. */
export type SeedOptions = DbOperations.SeedOptions;
/** Seed job identifiers grouped by outcome. */
export type SeedReceipt = DbOperations.SeedReceipt;
/** One durable subscription to a set of spaces. */
export type CdcSubscriptionSpec = DbOperations.CdcSubscriptionSpec;
/** One committed unit of ordered changes. */
export type CdcCommit = DbOperations.CdcCommit;
/** Consumer boundary for durable, at-least-once delivery. */
export type CdcDeliveryHandlers = DbOperations.CdcDeliveryHandlers;
/** Lifecycle of a change subscription. */
export type CdcRunnerHandle = DbOperations.CdcRunnerHandle;
/** Aggregate measurements without statements, parameters or connection strings. */
export type QueryMetricsSnapshot = DbOperations.QueryMetricsSnapshot;
