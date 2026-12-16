// Exploration only. Exercises Prisma 7.10.1 internals outside of published code.
import { type Context, context, ROOT_CONTEXT, trace } from 'npm:@opentelemetry/api@^1.9.1';

type Job = { otelParentCtx: Context };
type Loaders = {
  singleLoader(job: Job): Promise<unknown>;
  batchLoader(jobs: Job[]): Promise<unknown>;
};
const attached = new WeakMap<Loaders, () => void>();
function unsupported(): never {
  throw new Error('Unsupported Prisma 7 loader shape. SQL ownership cannot be verified.');
}

export function attach(client: object): () => void {
  const options = (client as { _requestHandler?: { dataloader?: { options?: Loaders } } })
    ._requestHandler?.dataloader?.options;
  if (
    !options || typeof options.singleLoader !== 'function' ||
    typeof options.batchLoader !== 'function'
  ) unsupported();
  const existing = attached.get(options);
  if (existing) return existing;
  const { singleLoader, batchLoader } = options;
  function parent(job: Job): Context {
    return job?.otelParentCtx ?? unsupported();
  }
  const single = (job: Job) => context.with(parent(job), () => singleLoader.call(options, job));
  const batch = (jobs: Job[]) => {
    const parents = jobs.map(parent);
    const ids = parents.map((p) => trace.getSpanContext(p)?.traceId);
    if (ids.every((id) => id === ids[0])) {
      return context.with(parents[0], () => batchLoader.call(options, jobs));
    }
    // One physical statement belongs to the batch. Preserve batching and ordering.
    const links = parents.flatMap((p) => {
      const span = trace.getSpanContext(p);
      return span ? [{ context: span }] : [];
    });
    return trace.getTracer('probe').startActiveSpan(
      'shared batch',
      { links },
      ROOT_CONTEXT,
      async (span) => {
        try {
          const otelParentCtx = context.active();
          return await batchLoader.call(options, jobs.map((job) => ({ ...job, otelParentCtx })));
        } finally {
          span.end();
        }
      },
    );
  };
  const dispose = () => {
    if (attached.get(options) !== dispose) return;
    if (options.singleLoader === single) options.singleLoader = singleLoader;
    if (options.batchLoader === batch) options.batchLoader = batchLoader;
    attached.delete(options);
  };
  options.singleLoader = single;
  options.batchLoader = batch;
  attached.set(options, dispose);
  return dispose;
}
