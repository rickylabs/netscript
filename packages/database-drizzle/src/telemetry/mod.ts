/**
 * Install sanitized database telemetry on targets and reserved connections.
 *
 * @example
 * ```ts
 * import { instrument, type DbTelemetryOptions } from '@netscript/database-drizzle/telemetry';
 * function attach(options: DbTelemetryOptions) {
 *   const metrics = instrument(options);
 *   const connection = metrics.connection();
 *   return { metrics, connection, plugins: [connection.plugin] };
 * }
 * ```
 * @module
 */
export {
  databaseTelemetry,
  type DatabaseTelemetryOptions,
  type ObservedSpace,
} from './database-telemetry.ts';
export {
  type DbInstrumentation,
  type DbTelemetryOptions,
  instrument,
  type InstrumentedConnection,
} from './instrument.ts';
export type { DbOperation, DbQueryRecord, DbQueryScope } from './sanitize.ts';
export type { SpaceDialect } from '../domain/space.ts';
