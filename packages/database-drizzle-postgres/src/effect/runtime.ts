import { AsyncLocalStorage } from 'node:async_hooks';
import * as Pg from '@effect/sql-pg/PgClient';
import { DbError } from '@netscript/database/contracts';
import { sql } from 'drizzle-orm';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { Cause, Context, Effect, Fiber, Layer, Redacted } from 'effect';
import { resolvePostgresConnection } from '../domain/capabilities.ts';
import { mapPostgresError } from '../domain/errors.ts';
import { quoteIdent, requireNonEmptyToken, targetIdentifier } from '../domain/identifiers.ts';
import { TENANT_ROLE_NAME, TENANT_SETTING_KEY } from '../domain/principals.ts';
import {
  assertNoActiveProbe,
  DATABASE_TX_PROBE_NAME,
  EFFECT_TX_PROBE_NAME,
  registerActiveProbe,
} from '../domain/probes.ts';

const effectTxStore = new AsyncLocalStorage<boolean>();
const effectTxProbe = Object.freeze({
  name: EFFECT_TX_PROBE_NAME,
  isActive: (): boolean => effectTxStore.getStore() === true,
});

let probeRegistered = false;
function ensureEffectProbeRegistered(): void {
  if (probeRegistered) return;
  registerActiveProbe(effectTxProbe);
  probeRegistered = true;
}

/** Effect 4 computation type preserving full success (`A`), error (`E`), and context (`R`) inference. */
export type EffectProgram<A, E = never, R = never> =
  & Pick<
    ReturnType<(typeof import('effect'))['Effect']['suspend']>,
    'pipe' | 'toString' | 'toJSON' | (typeof import('effect'))['Inspectable']['NodeInspectSymbol']
  >
  & {
    readonly ['~effect/Effect']: {
      _A: (_: never) => A;
      _E: (_: never) => E;
      _R: (_: never) => R;
    };
    [Symbol.iterator](): {
      next(...args: readonly unknown[]): IteratorResult<EffectProgram<A, E, R>, A>;
    };
  };

/** Effect 4 layer type preserving full output (`ROut`), error (`E`), and requirement (`RIn`) inference. */
export type EffectLayer<ROut, E = never, RIn = never> =
  & Pick<(typeof import('effect'))['Layer']['empty'], 'pipe'>
  & {
    readonly ['~effect/Layer']: {
      readonly _ROut: (_: ROut) => void;
      readonly _E: (_: never) => E;
      readonly _RIn: (_: never) => RIn;
    };
  };

/** Effect 4 service key type preserving identifier and service shape inference. */
export type EffectService<Identifier, Shape> =
  & EffectProgram<Shape, never, Identifier>
  & {
    readonly ['~effect/Context/Service']: '~effect/Context/Service';
    readonly Service: Shape;
    readonly Identifier: Identifier;
    readonly key: string;
  };

/** Configuration for `makeNetScriptEffectDbLayer`. */
export interface EffectDbConfig {
  /** Logical target identifier. */
  readonly target: string;
  /** PostgreSQL URI, ADO.NET string, or lazy connection resolver. */
  readonly connection: string | (() => string);
  /** Maximum connections in the `@effect/sql-pg` pool. */
  readonly maxConnections?: number;
  /** Enable fail-closed tenant RLS wrapping by default. Defaults to `false`. */
  readonly rlsEnabled?: boolean;
  /** Tenant NOLOGIN role assumed under RLS. Defaults to `'netscript_app_tenant'`. */
  readonly tenantRole?: string;
}

/** Per-operation Effect query options. */
export interface EffectDbQueryOptions {
  /** Override whether tenant RLS applies for this operation. */
  readonly rls?: boolean;
  /** Optional registered space name for diagnostics. */
  readonly space?: string;
}

/** Space selection passed to `EffectDbClient.transaction`. */
export interface EffectDbSpaceSelection {
  /** Whether tenant RLS is required for this transaction. */
  readonly rls?: boolean;
  /** Optional registered space name for diagnostics. */
  readonly space?: string;
}

/** Scoped Effect transaction handle fenced to the active transaction lifetime. */
export interface EffectDbTransaction {
  /** Run an Effect against the Drizzle Effect transaction; fails with `db.tx.context_mismatch` if scope closed. */
  run<A>(
    work: (
      db: Pick<
        InstanceType<(typeof import('drizzle-orm/effect-postgres'))['EffectPgDatabase']>,
        | 'execute'
        | 'select'
        | 'selectDistinct'
        | 'selectDistinctOn'
        | 'insert'
        | 'update'
        | 'delete'
        | 'with'
        | '$with'
      >,
    ) => EffectProgram<A, unknown, never>,
  ): EffectProgram<A, InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>>;
}

/** Effect 4 service interface for PostgreSQL 18 queries and scoped transactions. */
export interface EffectDbClient {
  /** Configured logical target name. */
  readonly target: string;
  /** Run a query effect with typed `DbError` mapping and optional RLS auto-transaction. */
  query<A>(
    work: (
      db: Pick<
        InstanceType<(typeof import('drizzle-orm/effect-postgres'))['EffectPgDatabase']>,
        | 'execute'
        | 'select'
        | 'selectDistinct'
        | 'selectDistinctOn'
        | 'insert'
        | 'update'
        | 'delete'
        | 'with'
        | '$with'
      >,
    ) => EffectProgram<A, unknown, never>,
    options?: EffectDbQueryOptions,
  ): EffectProgram<A, InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>>;
  /** Run a transaction effect with Effect-scoped RLS, fiber interruption rollback, and escaped-fiber fencing. */
  transaction<A>(
    work: (
      tx: EffectDbTransaction,
    ) => EffectProgram<
      A,
      InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>
    >,
    options?: EffectDbSpaceSelection,
  ): EffectProgram<A, InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>>;
  /** Read current `@effect/sql-pg` pool utilization counters. */
  poolStats(): EffectProgram<
    {
      readonly idle: number;
      readonly used: number;
      readonly acquiring: number;
      readonly pending: number;
      readonly min: number;
      readonly max: number;
    },
    InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>
  >;
}

/** Effect service key carrying verified `DbExecutionContext` per fiber (never ambient ALS). */
export const DbExecutionContextService: EffectService<
  | Parameters<(typeof import('@netscript/database/runtime'))['withDbExecutionContext']>[0]
  | undefined,
  | Parameters<(typeof import('@netscript/database/runtime'))['withDbExecutionContext']>[0]
  | undefined
> = Context.Service<
  | Parameters<(typeof import('@netscript/database/runtime'))['withDbExecutionContext']>[0]
  | undefined
>('@netscript/database-drizzle-postgres/DbExecutionContextService');

/** Effect service key exposing `EffectDbClient` for PostgreSQL 18. */
export const NetScriptEffectDb: EffectService<EffectDbClient, EffectDbClient> = Context.Service<
  EffectDbClient
>('@netscript/database-drizzle-postgres/NetScriptEffectDb');

/**
 * Provide a verified `DbExecutionContext` to an Effect fiber without reading ambient ALS.
 *
 * @param context Verified tenant and actor identity.
 * @returns An Effect pipe combinator binding `DbExecutionContextService`.
 * @example
 * ```ts
 * import { withEffectDbExecutionContext } from '@netscript/database-drizzle-postgres/effect';
 * import { Effect } from 'effect';
 * const program = Effect.succeed('ok').pipe(withEffectDbExecutionContext({ tenantId: 'tenant-1' }));
 * ```
 */
export function withEffectDbExecutionContext(
  context: Parameters<(typeof import('@netscript/database/runtime'))['withDbExecutionContext']>[0],
): <A, E, R>(
  effect: EffectProgram<A, E, R>,
) => EffectProgram<
  A,
  E,
  Exclude<
    R,
    | Parameters<(typeof import('@netscript/database/runtime'))['withDbExecutionContext']>[0]
    | undefined
  >
> {
  const frozen = Object.freeze({
    tenantId: context.tenantId,
    actorId: context.actorId,
  });
  return <A, E, R>(effect: EffectProgram<A, E, R>) =>
    Effect.provideService(effect as Effect.Effect<A, E, R>, DbExecutionContextService, frozen);
}

/**
 * Build an Effect 4 `Layer` providing `NetScriptEffectDb` over `@effect/sql-pg` and
 * `drizzle-orm/effect-postgres`, with fail-closed RLS, escaped-fiber fencing, clean
 * `Fiber.interrupt` rollback, and bidirectional mixed Promise/Effect transaction refusal.
 *
 * @param config Target name, connection source, pool size and default RLS policy.
 * @returns A self-contained `Layer` managing the `@effect/sql-pg` pool lifecycle.
 * @example
 * ```ts
 * import { makeNetScriptEffectDbLayer } from '@netscript/database-drizzle-postgres/effect';
 * const layer = makeNetScriptEffectDbLayer({
 *   target: 'main',
 *   connection: 'postgres://app:secret@127.0.0.1:5432/app',
 *   maxConnections: 4,
 * });
 * ```
 */
export function makeNetScriptEffectDbLayer(
  config: EffectDbConfig,
): EffectLayer<
  EffectDbClient,
  InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>
> {
  const target = targetIdentifier(config.target);
  const tenantRole = config.tenantRole ?? TENANT_ROLE_NAME;
  const defaultRls = config.rlsEnabled === true;

  const pgLayer = Layer.unwrap(
    Effect.try({
      try: () => {
        const url = resolvePostgresConnection(config.connection, target);
        return Pg.layer({
          url: Redacted.make(url),
          ...(config.maxConnections !== undefined ? { maxConnections: config.maxConnections } : {}),
        });
      },
      catch: (err) => mapPostgresError(err, { target }),
    }),
  );

  const serviceLayer = Layer.effect(
    NetScriptEffectDb,
    Effect.gen(function* () {
      ensureEffectProbeRegistered();
      const drizzleDb = yield* makeWithDefaults();

      function resolveRlsTenant(
        rlsRequired: boolean,
        space?: string,
      ): Effect.Effect<string | undefined, DbError, never> {
        return Effect.contextWith((ctx) => {
          if (!rlsRequired) return Effect.succeed(undefined);
          const execCtx = Context.getOrUndefined(ctx, DbExecutionContextService);
          return Effect.try({
            try: () => requireNonEmptyToken(execCtx?.tenantId, 'db.rls.denied', target),
            catch: (err) => mapPostgresError(err, { target, space, rlsContext: true }),
          });
        });
      }

      function checkNoPromiseTx(space?: string): Effect.Effect<void, DbError, never> {
        return Effect.try({
          try: () => assertNoActiveProbe(DATABASE_TX_PROBE_NAME, target),
          catch: (err) => mapPostgresError(err, { target, space }),
        });
      }

      const client: EffectDbClient = Object.freeze({
        target,
        transaction<A>(
          work: (tx: EffectDbTransaction) => EffectProgram<A, DbError, never>,
          options: EffectDbSpaceSelection = {},
        ): EffectProgram<A, DbError, never> {
          const rlsActive = options.rls ?? defaultRls;
          const space = options.space;
          return Effect.gen(function* () {
            yield* checkNoPromiseTx(space);
            const tenantId = yield* resolveRlsTenant(rlsActive, space);
            const scopeState = { live: true };

            const runTx = drizzleDb.transaction((rawTx) =>
              Effect.gen(function* () {
                if (rlsActive && tenantId) {
                  yield* rawTx.execute(
                    sql.raw(`SET LOCAL ROLE ${quoteIdent(tenantRole, 'tenantRole')}`),
                  );
                  yield* rawTx.execute(
                    sql`SELECT pg_catalog.set_config(${TENANT_SETTING_KEY}, ${tenantId}, true)`,
                  );
                }

                const guardedTx: EffectDbTransaction = Object.freeze({
                  run<R>(
                    op: (
                      db: Pick<
                        InstanceType<
                          (typeof import('drizzle-orm/effect-postgres'))['EffectPgDatabase']
                        >,
                        | 'execute'
                        | 'select'
                        | 'selectDistinct'
                        | 'selectDistinctOn'
                        | 'insert'
                        | 'update'
                        | 'delete'
                        | 'with'
                        | '$with'
                      >,
                    ) => EffectProgram<R, unknown, never>,
                  ): EffectProgram<R, DbError, never> {
                    return Effect.suspend(() => {
                      if (!scopeState.live) {
                        return Effect.fail(
                          new DbError('db.tx.context_mismatch', {
                            target,
                            ...(space ? { space } : {}),
                          }),
                        );
                      }
                      return (op(rawTx) as Effect.Effect<R, unknown, never>).pipe(
                        Effect.mapError((err) =>
                          mapPostgresError(err, { target, space, rlsContext: rlsActive })
                        ),
                      );
                    });
                  },
                });

                const workEffect: Effect.Effect<A, DbError, never> = Effect.contextWith(
                  (ctx) =>
                    Effect.callback<A, DbError>((resume) => {
                      const childFiber = effectTxStore.run(true, () =>
                        Effect.runForkWith(ctx)(
                          work(guardedTx) as Effect.Effect<A, DbError, never>,
                        ));
                      childFiber.addObserver((exit) => resume(exit));
                      return Effect.suspend(() => Fiber.interrupt(childFiber));
                    }),
                ) as Effect.Effect<A, DbError, never>;
                return yield* workEffect;
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    scopeState.live = false;
                  }),
                ),
              )
            ).pipe(
              Effect.mapError((err) =>
                mapPostgresError(err, { target, space, rlsContext: rlsActive })
              ),
            );

            return yield* runTx;
          });
        },
        query<A>(
          work: (
            db: Pick<
              InstanceType<(typeof import('drizzle-orm/effect-postgres'))['EffectPgDatabase']>,
              | 'execute'
              | 'select'
              | 'selectDistinct'
              | 'selectDistinctOn'
              | 'insert'
              | 'update'
              | 'delete'
              | 'with'
              | '$with'
            >,
          ) => EffectProgram<A, unknown, never>,
          options: EffectDbQueryOptions = {},
        ): EffectProgram<A, DbError, never> {
          const rlsActive = options.rls ?? defaultRls;
          const space = options.space;
          if (rlsActive) {
            return client.transaction((tx) => tx.run(work), { rls: true, space });
          }
          return Effect.gen(function* () {
            yield* checkNoPromiseTx(space);
            return yield* (work(drizzleDb) as Effect.Effect<A, unknown, never>).pipe(
              Effect.mapError((err) => mapPostgresError(err, { target, space })),
            );
          });
        },
        poolStats(): EffectProgram<
          {
            readonly idle: number;
            readonly used: number;
            readonly acquiring: number;
            readonly pending: number;
            readonly min: number;
            readonly max: number;
          },
          DbError,
          never
        > {
          return drizzleDb.$client.poolStats.pipe(
            Effect.map((stats) =>
              Object.freeze({
                idle: stats.idle,
                used: stats.used,
                acquiring: stats.acquiring,
                pending: stats.pending,
                min: stats.min,
                max: stats.max,
              })
            ),
            Effect.mapError((err) => mapPostgresError(err, { target })),
          );
        },
      });

      return client;
    }),
  );

  return serviceLayer.pipe(
    Layer.provide(pgLayer),
    Layer.catchCause((cause) =>
      Layer.effect(
        NetScriptEffectDb,
        Effect.fail(mapPostgresError(Cause.squash(cause), { target })),
      )
    ),
  );
}
