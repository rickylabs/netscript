/**
 * Optional Effect 4.2.0 bindings for PostgreSQL 18 with fiber-scoped RLS,
 * escaped-fiber fencing, clean interruption rollback and mixed-transaction refusal.
 *
 * @example
 * ```ts
 * import { makeNetScriptEffectDbLayer } from '@netscript/database-drizzle-postgres/effect';
 * const layer = makeNetScriptEffectDbLayer({
 *   target: 'main',
 *   connection: 'postgres://app:secret@127.0.0.1:5432/app',
 * });
 * ```
 * @module
 */
export { EFFECT_TX_PROBE_NAME } from '../domain/probes.ts';
export {
  DbExecutionContextService,
  type EffectDbClient,
  type EffectDbConfig,
  type EffectDbQueryOptions,
  type EffectDbSpaceSelection,
  type EffectDbTransaction,
  type EffectLayer,
  type EffectProgram,
  type EffectService,
  makeNetScriptEffectDbLayer,
  NetScriptEffectDb,
  withEffectDbExecutionContext,
} from './runtime.ts';
