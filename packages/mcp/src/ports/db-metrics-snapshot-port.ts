/** Standard OpenTelemetry / NetScript database metric instrument names. */
export type DbMetricInstrumentName =
  | 'db.client.connection.count'
  | 'db.client.connection.pending_requests'
  | 'db.client.connection.use_time'
  | 'db.client.connection.wait_time'
  | 'netscript.db.batch.size'
  | 'netscript.db.cdc.lag_ms'
  | 'netscript.db.lock.wait_ms';

/** One runtime database metric observation ingested from an OTel collector or sidecar. */
export interface DbRuntimeMetricSample {
  /** Instrument name matching `@netscript/database-drizzle` telemetry conventions. */
  readonly name: DbMetricInstrumentName | string;
  /** Numeric value in `unit` (`'s'`, `'ms'`, or `'1'`). */
  readonly value: number;
  /** Measurement unit; `'s'` is converted to milliseconds during bottleneck aggregation. */
  readonly unit?: 's' | 'ms' | '1';
  /** Optional service or resource label owning this sample. */
  readonly service?: string;
  /** Optional database target or space label. */
  readonly space?: string;
  /** Optional Unix timestamp in milliseconds when the observation was recorded. */
  readonly timestampUnixMs?: number;
}

/** Query filter passed to `DbMetricsSnapshotPort.getDbMetrics`. */
export interface DbMetricsQuery {
  /** Optional service filter. */
  readonly service?: string;
  /** Inclusive lower timestamp bound in Unix milliseconds. */
  readonly sinceUnixMs?: number;
}

/** Optional port supplying real runtime database meter samples to `analyze_db_bottlenecks`. */
export interface DbMetricsSnapshotPort {
  /** Fetch recorded database runtime metric samples without fabricating missing instruments. */
  getDbMetrics(query: DbMetricsQuery): Promise<readonly DbRuntimeMetricSample[]>;
}
