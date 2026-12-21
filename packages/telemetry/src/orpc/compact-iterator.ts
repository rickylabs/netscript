import { type Context, context, type Span, SpanStatusCode } from '@opentelemetry/api';
import { isAsyncIteratorObject, wrapAsyncIterator } from '@orpc/shared';

interface StreamOwner {
  readonly active: Context;
  readonly span: Span;
}

/** Per-request handoff from the procedure to the outer, encoded event iterator. */
export class CompactRequest {
  stream?: StreamOwner;

  async handle(next: () => Promise<unknown>): Promise<unknown> {
    let transferred = false;
    try {
      const result = await next();
      if (!this.stream) return result;
      if (result && typeof result === 'object' && 'response' in result) {
        const response = result.response;
        if (
          response && typeof response === 'object' && 'body' in response &&
          isAsyncIteratorObject(response.body)
        ) {
          const body = bindIterator(response.body, this.stream);
          const wrapped = { ...result, response: { ...response, body } };
          transferred = true;
          return wrapped;
        }
      }
      return result;
    } finally {
      // Encoding can fail before an iterator reaches the transport.
      if (!transferred && this.stream) {
        this.stream.span.setStatus({ code: SpanStatusCode.ERROR });
        this.stream.span.end();
      }
    }
  }
}

// Bind outside oRPC's own iterator wrapper. Its first next() may happen after
// the HTTP handler has returned, under a completely unrelated reader context.
function bindIterator(iterator: AsyncIterableIterator<unknown>, owner: StreamOwner) {
  return wrapAsyncIterator(iterator, {
    runWith: (run) => context.with(owner.active, run),
    onError() {
      owner.span.setStatus({ code: SpanStatusCode.ERROR });
    },
    onFinish() {
      owner.span.end();
    },
  });
}
