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
  createPostgresCommandStore,
  type PostgresCommandClient,
  type TransactionClientPort,
  type TransactionOptions,
} from '@netscript/database/commands/postgres';
import {
  type CommandDefinition,
  type CommandExecutor,
  type CommandExecutorOptions,
  defineCommand,
  jsonCodec,
} from '@netscript/service/commands';
import type {
  ClaimedCommandOutboxRow,
  CommandOutboxAcceptance,
  CommandOutboxDelivery,
  CommandOutboxRelayStore,
  CommandRelayFailureClass,
} from '@netscript/service/commands/relay';
import type {
  KvKey,
  KvStore,
  Principal,
  ProcedureRateLimitKeyContext,
  RateLimitDecision,
  RateLimitRequest,
  RateLimitStore,
  ServiceProcedureRateLimitOptions,
} from '@netscript/service/rate-limit';

// B
type ConnectionPlan = Readonly<{
  total: number;
  web: number;
  relays: number;
  relayTotal?: number;
  reserve?: number;
}>;
type Allocation = Readonly<{ web: readonly number[]; relays: readonly number[] }>;
declare function allocateConnections(plan: ConnectionPlan): Allocation;

// C
type Reservation =
  & RateLimitDecision
  & (
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: 'quota' | 'contention' | 'capacity' }
  );
interface VariableWindowStore extends RateLimitStore {
  readonly supportsVariableFixedWindow: true;
  consume(request: RateLimitRequest): Promise<Reservation>;
}
interface WindowKv extends KvStore {
  reserveFixedWindow(
    key: KvKey,
    limit: number,
    windowMs: number,
    endMs: number,
    signal?: AbortSignal,
  ): Promise<boolean>;
}
declare function createKvRateLimitStore(
  kv: WindowKv,
  options: { prefix: KvKey },
): VariableWindowStore;
type VariableOptions = Omit<ServiceProcedureRateLimitOptions, 'store' | 'limit'> & {
  readonly store: VariableWindowStore;
  readonly limit: (context: ProcedureRateLimitKeyContext) => number;
};
interface Builder {
  withProcedureRateLimit(options: ServiceProcedureRateLimitOptions | VariableOptions): Builder;
  withRPC(options: { validationStatus?: 400 | 422; smartCoercion?: boolean }): Builder;
}

// E
declare const keyOwner: unique symbol;
type CacheKey = { readonly [keyOwner]: true };
type Open<T> = { hit: true; value: T } | { hit: false; generation: string };
interface FencedKv extends KvStore {
  openFill<T>(key: KvKey, deadlineMs: number, signal: AbortSignal): Promise<Open<T>>;
  fill<T>(
    key: KvKey,
    generation: string,
    value: T,
    expiresAtMs: number,
    signal: AbortSignal,
  ): Promise<boolean>;
  evict(key: KvKey, signal: AbortSignal): Promise<void>;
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
type SafeTx<T> = {
  [K in keyof T as K extends RootOnly ? never : K]: '$parent' extends keyof T[K]
    ? Omit<T[K], RootOnly>
    : T[K];
};
type PostgresOptions = Omit<TransactionOptions, 'isolationLevel'> & {
  isolationLevel?: Exclude<TransactionOptions['isolationLevel'], 'Snapshot'>;
};
interface PrismaRoot<T> {
  $transaction<R>(work: (tx: T) => Promise<R>, options?: PostgresOptions): Promise<R>;
}
declare function prismaTransactions<T extends PostgresCommandClient>(
  client: PrismaRoot<T>,
): TransactionClientPort<SafeTx<T>>;
declare function createCommandExecutor<T>(
  options: CommandExecutorOptions<T> & { transactionTimeoutMs?: number },
): CommandExecutor<T>;
type Ingress = Readonly<{ principal: Principal; idempotencyKey?: string; correlationId?: string }>;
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
    invalidate?: (args: { input: I; value: O; principal: Principal }) => readonly CacheKey[];
  },
): Bound<Request, Reply>;

// F. All ownership tests include the store's clock and current disposition.
type Lease = Readonly<{ id: string; claimToken: string; claimUntil: Date }>;
type Claim = Readonly<{ limit: number; leaseMs: number; maxRecoveries: number }>;
type Settlement =
  & Lease
  & (
    | { result: 'published'; acceptance?: CommandOutboxAcceptance }
    | { result: 'failed'; failure: CommandRelayFailureClass; retryAt: Date | null }
  );
interface RecoveryStore extends CommandOutboxRelayStore {
  nextDue(signal: AbortSignal): Promise<Date | null>;
  claimDue(options: Claim, signal: AbortSignal): Promise<readonly ClaimedCommandOutboxRow[]>;
  settle(
    rows: readonly Settlement[],
    policy: { maxFailures: number; terminalPolicy: string | null },
    signal: AbortSignal,
  ): Promise<readonly string[]>;
  claimPending(
    options: Omit<Claim, 'maxRecoveries'> & { terminalPolicy: string },
    signal: AbortSignal,
  ): Promise<readonly (Terminal & Lease)[]>;
  settlePending(
    lease: Lease,
    outcome: 'ack' | { retryAt: Date },
    signal: AbortSignal,
  ): Promise<boolean>;
}
type Delivery = CommandOutboxDelivery & { readonly attempt: number };
type Terminal = Readonly<
  { id: string; destination: string; attempt: number; failure: CommandRelayFailureClass }
>;
type Wakeup = { listen(wake: () => void, signal: AbortSignal): Promise<() => Promise<void>> };
type Runner =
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
  }
  & (
    | {
      terminalPolicy: string;
      onTerminal: (event: Terminal, signal: AbortSignal) => Promise<void>;
    }
    | { terminalPolicy?: never; onTerminal?: never }
  );
declare function runCommandRelay(options: Runner): Promise<void>;

// G
declare function attachPrismaTracing<T extends object>(client: T): { dispose(): void };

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
declare const prisma: PrismaRoot<Callback>;
declare const kv: WindowKv & FencedKv;
declare const builder: Builder;
declare const relayStore: RecoveryStore;
declare const auditSink: Runner['sinks'] extends ReadonlyMap<string, infer S> ? S : never;
declare const postgresListener: Wakeup;
declare function saveDeadLetter(event: Terminal, signal: AbortSignal): Promise<void>;
declare function tenantOf(principal: Principal): string;
declare function quotaFrom(principal?: Principal): number;
declare const shutdown: AbortController;

const allocation = allocateConnections({ total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 1 });
const service = builder.withProcedureRateLimit({
  store: createKvRateLimitStore(kv, { prefix: ['notes-quota-v1'] }),
  windowMs: 60_000,
  limit: ({ principal }) => quotaFrom(principal),
}).withRPC({ validationStatus: 422, smartCoercion: false });
const attachment = attachPrismaTracing(prisma);
const transactions = prismaTransactions(prisma);
const store = createPostgresCommandStore(transactions, { transactionTimeoutMs: 5_000 });
const executor = createCommandExecutor({
  store,
  transactionTimeoutMs: 5_000,
  receiptClaimWaitMs: 1_000,
});
const notes = createReadCache<Note>(kv, { namespace: 'notes-v1', ttlMs: 30_000 });
const os = implement({
  notes: {
    edit: commandBaseContract.input(Note).output(Note),
    remove: commandBaseContract.route({ method: 'DELETE', successStatus: 204 }).input(Id).output(
      z.void(),
    ),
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
function probes(tx: SafeTx<Callback>, key: CacheKey, legacy: RateLimitStore) {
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
  // @ts-expect-error The adapter needs both window duration and absolute end.
  kv.reserveFixedWindow(['quota'], 100, 60_000);
  // @ts-expect-error The generated PostgreSQL root does not accept SQL Server isolation.
  prisma.$transaction(() => Promise.resolve(1), { isolationLevel: 'Snapshot' });
  // @ts-expect-error An ordinary string cannot target arbitrary shared KV keys.
  notes.evict(['notes:1']);
  // @ts-expect-error A legacy store cannot advertise classified dynamic quota decisions.
  builder.withProcedureRateLimit({ store: legacy, limit: () => 1, windowMs: 60_000 });
  const withBody = bindCommand(executor, deleteNote, {
    ...writePolicy,
    input: (input: Id, principal) => ({ ...input, tenant: tenantOf(principal) }),
  });
  // @ts-expect-error DELETE cannot return the stored object for a void schema.
  os.notes.remove.handler(withBody);
  return notes.read(key, () => Promise.resolve(null));
}
void [
  allocation,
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
