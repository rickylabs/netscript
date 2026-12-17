import { type Context, context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { getGlobalTracingHelper } from '@prisma/instrumentation-contract';

interface Job {
  readonly otelParentCtx?: Context;
  readonly otelChildCtx?: Context;
  readonly transaction?: object;
}

interface Loaders {
  batchBy(job: Job): string | undefined;
  singleLoader(job: Job): Promise<unknown>;
  batchLoader(jobs: Job[]): Promise<unknown[]>;
}

interface DataLoader {
  options: Loaders;
  request(job: Job): Promise<unknown>;
}

const owners = new WeakSet<Loaders>();

function captured(value?: Context): Context | undefined {
  return typeof value?.getValue === 'function' ? value : undefined;
}

function owner(job: Job): string {
  const parent = captured(job.otelParentCtx);
  if (!parent) return 'untraced';
  const span = trace.getSpanContext(parent);
  return span ? `${span.traceId}:${span.spanId}:${span.traceFlags}:${!!span.isRemote}` : 'root';
}

function checkedLoader(client: object): DataLoader {
  const { _clientVersion, _requestHandler } = client as {
    _clientVersion?: string;
    _requestHandler?: { dataloader?: DataLoader };
  };
  const loader = _requestHandler?.dataloader;
  const options = loader?.options;
  if (options && owners.has(options)) throw new Error('Prisma tracing already attached');
  if (
    _clientVersion !== '7.10.1' || !loader || !options ||
    typeof loader.request !== 'function' || Object.hasOwn(loader, 'request') ||
    !Object.isExtensible(loader) ||
    !['batchBy', 'singleLoader', 'batchLoader'].every((key) => {
      const field = Object.getOwnPropertyDescriptor(options, key);
      return field?.writable && typeof field.value === 'function';
    })
  ) {
    throw new Error(
      'Unsupported Prisma client or loader shape. Expected a stock Prisma 7.10.1 client',
    );
  }
  return loader;
}

/**
 * Restore each Prisma 7.10.1 loader job's OpenTelemetry context. Call once per client
 * after enabling tracing and before submitting queries. Stop new work before disposal.
 * @param client Stock generated client. No prototype or transaction method is changed.
 * @returns A reusable disposal promise that drains queued and running loader jobs.
 * @example
 * ```ts
 * import { attachPrismaTracing } from '@netscript/database/tracing';
 * declare const client: object;
 * const attachment = attachPrismaTracing(client);
 * await attachment.dispose();
 * ```
 */
export function attachPrismaTracing<T extends object>(client: T): { dispose(): Promise<void> } {
  const loader = checkedLoader(client);
  const { options, request } = loader;
  if (!getGlobalTracingHelper()?.isEnabled()) {
    throw new Error('Call enablePrismaTracing before constructing Prisma clients');
  }
  const { batchBy, singleLoader, batchLoader } = options;

  // Prisma schedules a single next-tick dispatch for all groups. Partition eligible
  // reads before that tick so Prisma still owns sorting and result correspondence.
  function group(job: Job) {
    const key = batchBy.call(options, job);
    return key && !job.transaction ? JSON.stringify([key, owner(job)]) : key;
  }
  async function single(job: Job) {
    // Verbose captures the operation span after the original call site.
    // A disabled helper supplies neither context. Let Prisma dispatch normally.
    const scope = captured(job.otelChildCtx) ?? captured(job.otelParentCtx);
    const run = () => singleLoader.call(options, job);
    return await (scope ? context.with(scope, run) : run());
  }
  async function batch(jobs: Job[]) {
    const first = owner(jobs[0]);
    // An explicit transaction is indivisible. Attribute shared work to no
    // individual caller, even when the dispatch tick inherited the first parent.
    const scope = jobs.some((job) => owner(job) !== first)
      ? ROOT_CONTEXT
      : captured(jobs[0].otelParentCtx);
    const run = () => batchLoader.call(options, jobs);
    return await (scope ? context.with(scope, run) : run());
  }

  // Count at enqueue, before dispatch can yield. Tracking just single/batch would
  // allow dispose to detach in the gap between request() and process.nextTick().
  let pending = 0;
  let drain: PromiseWithResolvers<void> | undefined;
  async function tracked(job: Job) {
    pending++;
    try {
      return await request.call(loader, job);
    } finally {
      if (--pending === 0) drain?.resolve();
    }
  }
  Object.defineProperty(loader, 'request', { value: tracked, writable: true, configurable: true });
  options.batchBy = group;
  options.singleLoader = single;
  options.batchLoader = batch;
  owners.add(options);

  let completion: Promise<void> | undefined;
  async function detach() {
    if (pending) {
      drain = Promise.withResolvers<void>();
      await drain.promise;
    }
    if (loader.request === tracked) Reflect.deleteProperty(loader, 'request');
    if (options.batchBy === group) options.batchBy = batchBy;
    if (options.singleLoader === single) options.singleLoader = singleLoader;
    if (options.batchLoader === batch) options.batchLoader = batchLoader;
    owners.delete(options);
  }
  return { dispose: () => completion ??= detach() };
}
