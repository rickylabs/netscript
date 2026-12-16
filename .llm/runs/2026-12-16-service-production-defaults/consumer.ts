// Compile-only design exhibit. Proposed APIs are declarations, never runtime shims.
// The fixture models one generated callback. Actual Prisma overloads need an integration test.
import { implement } from 'npm:@orpc/server@^1.17.3';
import { z } from 'zod';
import {
  commandBaseContract,
  type CommandErrorConstructors,
  throwCommandContractError,
} from '@netscript/contracts/commands';
import {
  type CommandOutboxRetentionStore,
  type CommandStorePort,
  createPostgresCommandStore as currentPostgresStore,
  type PostgresCommandClient,
  type PostgresCommandStoreOptions,
  type TransactionOptions,
} from '@netscript/database/commands/postgres';
import {
  type CommandActor,
  type CommandDefinition,
  type CommandExecutor,
  type CommandExecutorOptions,
  defineCommand,
  jsonCodec,
} from '@netscript/service/commands';
import type {
  ClaimedCommandOutboxRow,
  CommandJson,
  CommandOutboxAcceptance,
  CommandOutboxDelivery,
  CommandOutboxRelayOptions,
  CommandRelayFailureClass,
} from '@netscript/service/commands/relay';
import type {
  KvKey,
  KvRateLimitStoreOptions,
  KvStore,
  Principal,
  ProcedureRateLimitKeyContext,
  RateLimitRequest,
  RateLimitStore,
  ServiceProcedureRateLimitOptions,
} from '@netscript/service/rate-limit';
import type { ServiceBuilder, ServiceHandlerContext, ServiceRouter } from '@netscript/service';
import type { PrismaTracingConfig } from '@netscript/database/tracing';

// B
type ConnectionPlan = Readonly<{
  total: number;
  web: number;
  relays: number;
  relayTotal?: number;
  reserve?: number;
}>;
type Allocation = Readonly<{
  web: readonly number[];
  relays: readonly number[];
  limitFor(role: 'web' | 'relay', index: number): number;
}>;
declare function allocateConnections(plan: ConnectionPlan): Allocation;

// C. Only the explicit variable policy uses the store's clock and classified decisions.
type Reservation =
  & Readonly<{ observedAt: number; resetAt: number }>
  & (
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: 'quota' | 'contention' | 'capacity' }
  );
interface VariableWindowStore {
  readonly supportsVariableFixedWindow: true;
  reserve(request: Omit<RateLimitRequest, 'now'>): Promise<Reservation>;
}
interface WindowKv extends KvStore {
  reserveFixedWindow(
    key: KvKey,
    limit: number,
    windowMs: number,
    signal?: AbortSignal,
  ): Promise<Reservation>;
}
declare function createKvRateLimitStore(
  kv: WindowKv,
  options: Pick<KvRateLimitStoreOptions, 'prefix'> & {
    variable: true;
    policy?: { readonly kind: 'fixed-window' };
  },
): VariableWindowStore;
declare function createKvRateLimitStore(
  kv: KvStore,
  options: KvRateLimitStoreOptions & { variable?: false },
): RateLimitStore;
type VariableOptions = Omit<ServiceProcedureRateLimitOptions, 'store' | 'limit' | 'now'> & {
  readonly store: VariableWindowStore;
  readonly limit: (context: ProcedureRateLimitKeyContext & { principal: Principal }) => number;
  readonly anonymous: 'deny' | number;
  readonly now?: never;
};
type TraceDetail = 'compact' | 'verbose';
type ExistingRpc = NonNullable<Parameters<ServiceBuilder<ServiceRouter>['withRPC']>[0]>;
interface Builder {
  withProcedureRateLimit(options: ServiceProcedureRateLimitOptions | VariableOptions): Builder;
  withRPC(
    options?: ExistingRpc & {
      validationStatus?: 400 | 422;
      responseHeaders?: boolean;
      traceDetail?: TraceDetail;
    },
  ): Builder;
}

// E
declare const keyOwner: unique symbol;
type CacheKey = { readonly [keyOwner]: true };
type Open<T> = { hit: true; value: T } | { hit: false; generation: string };
interface FencedKv extends KvStore {
  openFill<T>(
    key: KvKey,
    limits: { loadMs: number; ttlMs: number },
    signal: AbortSignal,
  ): Promise<Open<T>>;
  fill<T>(
    key: KvKey,
    generation: string,
    value: T,
    signal: AbortSignal,
  ): Promise<boolean>;
  evict(key: KvKey, signal: AbortSignal): Promise<void>;
}
export interface ReadCacheUnavailable extends Error {
  readonly code: 'READ_CACHE_UNAVAILABLE';
  readonly reason: 'capacity' | 'deadline' | 'storage';
}
interface ReadCache<T> {
  key(partition: string, ...parts: string[]): CacheKey;
  read(
    key: CacheKey,
    load: (signal: AbortSignal) => Promise<T | null>,
    options?: { signal?: AbortSignal },
  ): Promise<{ value: T | null; hit: boolean }>;
  evict(keys: readonly CacheKey[]): Promise<'evicted' | 'queued' | 'dropped'>;
  close(): Promise<void>;
}
declare function createReadCache<T>(kv: FencedKv, options: {
  namespace: string;
  ttlMs: number;
  loadMs?: number;
  evictionMs?: number;
  loaders?: number;
  waitersPerKey?: number;
  repairKeys?: number;
  fallbackOnStorageError?: boolean;
}): ReadCache<T>;

// D
type RootOnly =
  | '$transaction'
  | '$connect'
  | '$disconnect'
  | '$on'
  | '$use'
  | '$extends'
  | '$parent'
  | '$executeRawInternal'
  | '$queryRawInternal';
type Visible<T> = {
  [K in keyof T as K extends string ? K extends RootOnly | `_${string}` ? never : K : never]: T[K];
};
type SafeTx<T> = {
  [K in keyof Visible<T>]: '$parent' extends keyof Visible<T>[K] ? Visible<Visible<T>[K]>
    : Visible<T>[K];
};
type PostgresOptions = Omit<TransactionOptions, 'isolationLevel'> & {
  isolationLevel?: Exclude<TransactionOptions['isolationLevel'], 'Snapshot'>;
};
interface PrismaRoot<T> {
  $transaction<R>(work: (tx: T) => Promise<R>, options?: PostgresOptions): Promise<R>;
}
declare function prismaTransactions<T extends PostgresCommandClient>(
  client: PrismaRoot<T>,
): PrismaRoot<SafeTx<T>>;
declare function createPostgresCommandStore<T extends PostgresCommandClient>(
  client: PrismaRoot<T>,
  options: PostgresCommandStoreOptions & {
    notifyCommitted?: (signal: AbortSignal) => Promise<void>;
  },
): CommandStorePort<T>;
declare function createCommandExecutor<T>(
  options: CommandExecutorOptions<T> & { transactionTimeoutMs?: number },
): CommandExecutor<T>;
// Public context stays optional. HTTP ingress takes precedence over local fields.
type Ingress = ServiceHandlerContext & { readonly idempotencyKey?: string; resHeaders?: Headers };
type Bound<I, O> = (args: {
  context: Ingress;
  input: I;
  errors: CommandErrorConstructors;
  signal?: AbortSignal;
}) => Promise<O>;
type Projection<I, O> = (value: I, principal: Principal) => O;
type Mapping<I, O, Request, Reply> =
  & ({ input: Projection<Request, I> } | ([Request] extends [I] ? { input?: never } : never))
  & ({ output: Projection<O, Reply> } | ([O] extends [Reply] ? { output?: never } : never));
declare function bindCommand<N extends string, I, O, Tx, Request = I, Reply = O>(
  executor: CommandExecutor<Tx>,
  definition: CommandDefinition<N, I, O, Tx>,
  options: Mapping<I, O, Request, Reply> & {
    keyMode?: 'literal' | 'sha256-hex';
    mapConflict: (error: unknown, errors: CommandErrorConstructors) => never;
    expectedVersion?: Projection<I, string>;
    actor?: (principal: Principal) => Extract<CommandActor, { kind: 'principal' }>;
    invalidate?: (args: { input: I; value: O; principal: Principal }) => readonly CacheKey[];
  },
): Bound<Request, Reply>;

// F. Store time governs leases and retries. The service decodes raw payloads.
type Lease = Readonly<{ id: string; claimToken: string; claimUntil: Date }>;
type Claim = Readonly<
  { limit: number; leaseMs: number; maxRecoveries: number; claimToken: string }
>;
type Claimed = ClaimedCommandOutboxRow & Readonly<{ failureCount: number; remainingMs: number }>;
type Settlement =
  & Lease
  & (
    | { result: 'published'; acceptance?: CommandOutboxAcceptance }
    | { result: 'failed'; failure: CommandRelayFailureClass; retryDelayMs: number | null }
    | { result: 'unstarted' }
  );
interface RecoveryStore extends CommandOutboxRetentionStore {
  nextDue(terminalPolicy: string | null, signal: AbortSignal): Promise<{
    deliveryInMs: number | null;
    pendingInMs: number | null;
  }>;
  claimDue(options: Claim, signal: AbortSignal): Promise<readonly Claimed[]>;
  settle(
    rows: readonly Settlement[],
    policy: { maxFailures: number; terminalPolicy: string | null },
    signal: AbortSignal,
  ): Promise<readonly string[]>;
  claimPending(
    options: Omit<Claim, 'maxRecoveries'> & { terminalPolicy: string },
    signal: AbortSignal,
  ): Promise<
    readonly (Claimed & {
      failure: CommandRelayFailureClass;
      notificationAttempts: number;
    })[]
  >;
  settlePending(
    lease: Lease,
    outcome: 'ack' | { retryDelayMs: number },
    signal: AbortSignal,
  ): Promise<boolean>;
}
declare function createPostgresCommandOutboxRelayStore<T extends PostgresCommandClient>(
  transactions: PrismaRoot<T>,
  options: PostgresCommandStoreOptions & {
    recovery: true;
    root: PrismaRoot<T> & Pick<PostgresCommandClient, '$queryRawUnsafe'>;
  },
): RecoveryStore;
type Delivery = CommandOutboxDelivery & { readonly attempt: number };
type Terminal = Readonly<
  & {
    id: string;
    destination: string;
    attempt: number;
    failure: CommandRelayFailureClass;
  }
  & (
    | { decoded: true; topic: string; payload: CommandJson }
    | { decoded: false; topic?: never; payload?: never }
  )
>;
type Wakeup = { listen(wake: () => void, signal: AbortSignal): Promise<() => Promise<void>> };
declare function createPostgresRelayListener(
  options: { connectionString: string; channel: string },
): Wakeup;
interface OutboxNotifier {
  (signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}
declare function createPostgresOutboxNotifier<T>(
  root: PrismaRoot<T> & Pick<PostgresCommandClient, '$queryRawUnsafe'>,
  channel: string,
): OutboxNotifier;
type Runner =
  & Partial<Pick<CommandOutboxRelayOptions, 'clock' | 'ids' | 'classify' | 'maxRetryDelayMs'>>
  & {
    store: RecoveryStore;
    sinks: ReadonlyMap<string, {
      readonly id: string;
      publish(event: Delivery, signal: AbortSignal): Promise<void | CommandOutboxAcceptance>;
    }>;
    signal: AbortSignal;
    wakeup?: Wakeup;
    batchSize?: number;
    concurrency?: number;
    leaseMs?: number;
    drainMs?: number;
    maxFailures?: number;
    maxRecoveries?: number;
    retryDelayMs?: (failureCount: number) => number;
    scheduler?: {
      monotonicMs(): number;
      sleep(ms: number, signal: AbortSignal): Promise<void>;
    };
  }
  & (
    | { telemetry: NonNullable<CommandOutboxRelayOptions['telemetry']>; provider: 'postgres' }
    | { telemetry?: never; provider?: never }
  )
  & (
    | {
      terminalPolicy: string;
      onTerminal: (event: Terminal, signal: AbortSignal) => Promise<void>;
    }
    | { terminalPolicy?: never; onTerminal?: never }
  );
declare function runCommandRelay(options: Runner): Promise<void>;

// G
declare function enablePrismaTracing(
  options?: PrismaTracingConfig & { traceDetail?: TraceDetail },
): void;
declare function attachPrismaTracing<T extends object>(client: T): { dispose(): Promise<void> };

// Positive and negative type probes against today's contracts and oRPC.
const Id = z.object({ id: z.int().positive() });
const Note = Id.extend({ text: z.string() });
type Note = z.infer<typeof Note>;
type Id = z.infer<typeof Id>;
type Change = Note & { tenant: string };
interface Callback extends PostgresCommandClient {
  readonly $parent: PrismaRoot<Callback>;
  $executeRawInternal(): Promise<number>;
  $queryRawInternal(): Promise<unknown>;
  note: { readonly $parent: PrismaRoot<Callback>; update(change: Change): Promise<Note> };
  $disconnect(): Promise<void>;
}
declare const prisma: PrismaRoot<Callback> & Pick<PostgresCommandClient, '$queryRawUnsafe'>;
declare const kv: WindowKv & FencedKv;
declare const builder: Builder;
declare const auditSink: Runner['sinks'] extends ReadonlyMap<string, infer S> ? S : never;
declare const connectionString: string;
const channel = 'notes_outbox_v1';
const postgresListener = createPostgresRelayListener({ connectionString, channel });
declare function saveDeadLetter(event: Terminal, signal: AbortSignal): Promise<void>;
declare function tenantOf(principal: Principal): string;
declare function quotaFrom(principal: Principal): number;
declare const shutdown: AbortController;

const allocation = allocateConnections({ total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 1 });
const service = builder.withProcedureRateLimit({
  store: createKvRateLimitStore(kv, { prefix: ['notes-quota-v1'], variable: true }),
  anonymous: 'deny',
  windowMs: 60_000,
  limit: ({ principal }) => quotaFrom(principal),
}).withRPC({
  validationStatus: 422,
  smartCoercion: false,
  responseHeaders: true,
  traceDetail: 'compact',
});
enablePrismaTracing({ traceDetail: 'compact' });
const attachment = attachPrismaTracing(prisma);
const transactions = prismaTransactions(prisma);
const relayStore = createPostgresCommandOutboxRelayStore(transactions, {
  transactionTimeoutMs: 5_000,
  recovery: true,
  root: prisma,
});
const notifyCommitted = createPostgresOutboxNotifier(prisma, channel);
const store = createPostgresCommandStore(transactions, {
  transactionTimeoutMs: 5_000,
  notifyCommitted,
});
const executor = createCommandExecutor({
  store,
  transactionTimeoutMs: 5_000,
  receiptClaimWaitMs: 1_000,
});
const notes = createReadCache<Note>(kv, { namespace: 'notes-v1', ttlMs: 30_000 });
const os = implement({
  notes: {
    edit: commandBaseContract.route({
      method: 'PATCH',
      path: '/notes/{id}',
      inputStructure: 'detailed',
    }).input(
      z.object({
        params: z.object({ id: z.coerce.number().int().positive() }),
        body: z.strictObject({ text: z.string() }),
      }).transform(({ params, body }) => ({ ...params, ...body })),
    ).output(Note),
    remove: commandBaseContract.route({
      method: 'DELETE',
      path: '/notes/{id}',
      successStatus: 204,
      inputStructure: 'detailed',
    }).input(
      z.object({
        params: z.object({ id: z.coerce.number().int().positive() }),
        body: z.undefined(),
      }).transform(({ params }) => params),
    ).output(z.void()),
  },
}).$context<Ingress>();
const updateNote = defineCommand<'note.updated', Change, Note, SafeTx<Callback>>({
  name: 'note.updated',
  definitionVersion: 1,
  idempotency: {
    scope: ({ actor }) => actor.subject,
    fingerprint: (change) => ({ ...change }),
    response: jsonCodec(Note),
  },
  records: { audit: 'forbidden', outbox: 'required' },
  async handle(ctx) {
    const change = ctx.envelope.input;
    const note = await ctx.tx.note.update(change);
    ctx.publish({
      destination: 'audit',
      topic: 'note.updated',
      payload: { tenant: change.tenant, id: note.id },
      codec: jsonCodec(Id.extend({ tenant: z.string() })),
    });
    return note;
  },
});
const writePolicy = {
  keyMode: 'sha256-hex',
  mapConflict: throwCommandContractError,
  invalidate: ({ value, principal }: { value: Id; principal: Principal }) => [
    notes.key(tenantOf(principal), String(value.id)),
  ],
} as const;
const update = bindCommand(executor, updateNote, {
  ...writePolicy,
  input: (input: Note, principal) => ({ ...input, tenant: tenantOf(principal) }),
});
const edit = os.notes.edit.handler(update);
declare const deleteNote: CommandDefinition<
  'note.deleted',
  Id & { tenant: string },
  Id,
  SafeTx<Callback>
>;
const remove = os.notes.remove.handler(bindCommand(executor, deleteNote, {
  ...writePolicy,
  input: (input: Id, principal) => ({ ...input, tenant: tenantOf(principal) }),
  output: () => undefined,
}));
const variable = createKvRateLimitStore(kv, { prefix: ['q'], variable: true });
function probes(tx: SafeTx<Callback>, key: CacheKey, legacy: RateLimitStore, lease: Lease) {
  const publicContext: ServiceHandlerContext = {};
  const ingress: Ingress = publicContext;
  const disposal: Promise<void> = attachment.dispose();
  void [ingress, disposal, notifyCommitted.close()];
  // @ts-expect-error Only a root may notify outside the transaction.
  createPostgresOutboxNotifier(tx, channel);
  const retry: Settlement = {
    ...lease,
    result: 'failed',
    failure: 'unavailable',
    // @ts-expect-error Only relative delays can set a retry schedule.
    retryAt: lease.claimUntil,
  };
  void retry;
  // @ts-expect-error A transaction cannot disconnect the root.
  tx.$disconnect();
  // @ts-expect-error The transaction must not expose a second transaction through its parent.
  tx.$parent.$transaction;
  // @ts-expect-error A model delegate must not return the raw parent client either.
  tx.note.$parent.$transaction;
  // @ts-expect-error The public transaction surface excludes internal query entrypoints.
  tx.$queryRawInternal();
  // @ts-expect-error The public transaction surface excludes internal mutation entrypoints.
  tx.$executeRawInternal();
  // @ts-expect-error Passing an app-computed window end risks a stale reservation.
  kv.reserveFixedWindow(['quota'], 100, 60_000, 120_000);
  // @ts-expect-error No SQL Server isolation on the adapter either.
  transactions.$transaction(() => Promise.resolve(1), { isolationLevel: 'Snapshot' });
  // @ts-expect-error No implicit anonymous behavior.
  builder.withProcedureRateLimit({ store: variable, limit: () => 1, windowMs: 60_000 });
  const clockOverride = {
    store: variable,
    limit: () => 1,
    windowMs: 60_000,
    anonymous: 'deny',
    now: Date.now,
  } as const;
  // @ts-expect-error The store owns dynamic time.
  builder.withProcedureRateLimit(clockOverride);
  // @ts-expect-error Variable GCRA has no policy migration contract.
  createKvRateLimitStore(kv, { prefix: ['x'], variable: true, policy: { kind: 'gcra' } });
  // @ts-expect-error The generated PostgreSQL root does not accept SQL Server isolation.
  prisma.$transaction(() => Promise.resolve(1), { isolationLevel: 'Snapshot' });
  // @ts-expect-error An ordinary string cannot target arbitrary shared KV keys.
  notes.evict(['notes:1']);
  const noCapability = {
    store: legacy,
    anonymous: 'deny',
    limit: () => 1,
    windowMs: 60_000,
  } as const;
  // @ts-expect-error Legacy stores have no classified dynamic quota decisions.
  builder.withProcedureRateLimit(noCapability);
  builder.withProcedureRateLimit({
    store: createKvRateLimitStore(kv, {
      prefix: ['static'],
      maxAttempts: 8,
      policy: { kind: 'gcra' },
    }),
    limit: 1,
    windowMs: 60_000,
    now: Date.now,
  });
  currentPostgresStore(transactions, { transactionTimeoutMs: 5_000 });
  const withBody = bindCommand(executor, deleteNote, {
    ...writePolicy,
    input: (input: Id, principal) => ({ ...input, tenant: tenantOf(principal) }),
  });
  // @ts-expect-error DELETE cannot return the stored object for a void schema.
  os.notes.remove.handler(withBody);
  return notes.read(key, () => Promise.resolve(null));
}
void [
  allocation.limitFor('web', 0),
  service,
  attachment,
  edit,
  remove,
  probes,
  () =>
    runCommandRelay({
      store: relayStore,
      sinks: new Map([['audit', auditSink]]),
      wakeup: postgresListener,
      maxFailures: 3,
      terminalPolicy: 'dead-letter-v1',
      onTerminal: saveDeadLetter,
      signal: shutdown.signal,
    }),
];
