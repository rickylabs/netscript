/** Apply deadlines around preparation, transport retries and response decoding. @module */
import { AsyncIteratorClass, TimeoutError } from '@orpc/client';
import { TimeoutLinkPlugin } from '@orpc/client/plugins';
import {
  anyAbortSignal,
  intercept,
  isAsyncIteratorObject,
  listenAbort,
  runWithSignal,
  wrapReadableStream,
} from '@orpc/shared';
import type { ClientLinkPort } from '../ports/client-link-factory.ts';
import type { ServiceClientContext } from '../ports/service-client.ts';
import type { ResolvedTransportPolicy } from './transport-policy.ts';

/**
 * Apply the standard plugin once around the logical call. Installing it on each
 * inner RPCLink would restart its timer on retries managed by contributions.
 */
export function withClientTimeouts<T extends ServiceClientContext>(
  link: ClientLinkPort<T>,
  { timeout, streamingTimeout }: ResolvedTransportPolicy,
): ClientLinkPort<T> {
  if (timeout === undefined && streamingTimeout === undefined) return link;
  const { interceptors } = new TimeoutLinkPlugin<T>({ timeout }).init({});
  return {
    async call(path, input, options) {
      const controller = streamingTimeout === undefined ? undefined : new AbortController();
      const signal = anyAbortSignal([options.signal, options.context.signal, controller?.signal]);
      const deadline = timeout === undefined ? undefined : Date.now() + timeout;
      const output = await intercept(
        interceptors,
        { ...options, path: [...path], input, signal },
        (call) =>
          runWithSignal(
            call.signal,
            () => link.call(call.path, call.input, { ...options, deadline, signal: call.signal }),
          ),
      );
      // beta.55 stops the client timer when the first result is available.
      // A stream has its own lifetime, including the time between events.
      if (!controller || streamingTimeout === undefined) return output;
      const iterator = isAsyncIteratorObject(output);
      if (!iterator && !(output instanceof ReadableStream)) return output;
      const timer = setTimeout(() => {
        controller.abort(new TimeoutError(`Stream timed out after ${streamingTimeout}ms`));
      }, streamingTimeout);
      // The transport may return a stream that ignores its request signal.
      // Cancel idle producers as well as rejecting an outstanding read.
      const lifetime = signal ?? controller.signal;
      if (iterator) {
        // Only reads race the signal. Cancellation may need to release resources
        // after the deadline, so an abort and an explicit return share one close.
        let closing: Promise<unknown> | undefined;
        const close = () => closing ??= Promise.resolve().then(() => output.return?.());
        const unlisten = listenAbort(lifetime, () => {
          clearTimeout(timer);
          close().catch(() => {});
        });
        return new AsyncIteratorClass(
          () => runWithSignal(lifetime, () => output.next()),
          async ({ kind }) => {
            clearTimeout(timer);
            unlisten();
            if (kind === 'cancelled') await close();
          },
        );
      }
      const unlisten = listenAbort(lifetime, () => clearTimeout(timer));
      const onFinish = () => {
        clearTimeout(timer);
        unlisten();
      };
      // Web Streams forwards the abort reason to both the reader and the source.
      const stream = output.pipeThrough(new TransformStream(), { signal: lifetime });
      return wrapReadableStream(stream, { onFinish });
    },
  };
}
