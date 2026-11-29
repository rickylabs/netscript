import { assert, assertEquals, assertRejects } from '@std/assert';
import { captureInProcessRootSnapshot, InProcessServiceError } from '../../src/in-process/mod.ts';
import { createInProcessFetch } from '../../src/in-process/fetch-adapter.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

Deno.test('fetch adapter terminal paths: EOF, pre-abort, sync setup abort, sync throw, null body', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  // 1. Normal EOF unlocks source stream cleanly.
  let eofSrc!: ReadableStream<Uint8Array>;
  const eofFetch = createInProcessFetch(
    {
      fetch() {
        let sent = false;
        eofSrc = new ReadableStream<Uint8Array>({
          pull(c) {
            if (!sent) {
              sent = true;
              c.enqueue(new TextEncoder().encode('hello-eof'));
            } else {
              c.close();
            }
          },
        });
        return new Response(eofSrc);
      },
    },
    'echo',
  );
  const eofCtrl = new AbortController();
  const eofRes = await eofFetch('https://echo.in-process.localhost/eof', {
    signal: eofCtrl.signal,
  });
  assertEquals(await eofRes.text(), 'hello-eof');
  assertEquals(eofSrc.locked, false);

  // 2. Pre-aborted signal rejects immediately before entering app.fetch().
  let handlerEntered = false;
  const preAbortFetch = createInProcessFetch(
    {
      fetch() {
        handlerEntered = true;
        return new Response('should-not-run');
      },
    },
    'echo',
  );
  const preCtrl = new AbortController();
  preCtrl.abort(new Error('already-aborted'));
  await assertRejects(
    () => preAbortFetch('https://echo.in-process.localhost/pre', { signal: preCtrl.signal }),
    Error,
    'already-aborted',
  );
  assertEquals(handlerEntered, false);

  // 3. Synchronous abort inside app.fetch setup rejects caller and cancels returned body once.
  let syncAbortCancels = 0;
  const syncCtrl = new AbortController();
  const syncAbortFetch = createInProcessFetch(
    {
      fetch() {
        syncCtrl.abort(new Error('sync-setup-abort'));
        return new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              syncAbortCancels += 1;
            },
          }),
        );
      },
    },
    'echo',
  );
  await assertRejects(
    () => syncAbortFetch('https://echo.in-process.localhost/sync', { signal: syncCtrl.signal }),
    Error,
    'sync-setup-abort',
  );
  await new Promise((r) => setTimeout(r, 10));
  assertEquals(syncAbortCancels, 1);

  // 4. Synchronous throw from app.fetch converts to rejected Promise on signalled and unsignalled calls.
  const throwingFetch = createInProcessFetch(
    {
      fetch() {
        throw new Error('sync-app-boom');
      },
    },
    'echo',
  );
  await assertRejects(
    () => throwingFetch('https://echo.in-process.localhost/throw-unsignalled'),
    Error,
    'sync-app-boom',
  );
  await assertRejects(
    () =>
      throwingFetch('https://echo.in-process.localhost/throw-signalled', {
        signal: new AbortController().signal,
      }),
    Error,
    'sync-app-boom',
  );

  // 5. Null-body response passes through cleanly on both signalled and unsignalled calls.
  const nullBodyFetch = createInProcessFetch(
    { fetch: () => new Response(null, { status: 204 }) },
    'echo',
  );
  const nb1 = await nullBodyFetch('https://echo.in-process.localhost/null-1');
  assertEquals(nb1.status, 204);
  assertEquals(nb1.body, null);
  const nb2 = await nullBodyFetch('https://echo.in-process.localhost/null-2', {
    signal: new AbortController().signal,
  });
  assertEquals(nb2.status, 204);
  assertEquals(nb2.body, null);
});

Deno.test('fetch adapter unlocks source immediately on abort, stopImmediatePropagation(), and consumer cancel even when source cancel() stalls or rejects', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  // 1. Post-headers abort with earlier stopImmediatePropagation() listener on caller signal.
  let sipSrc!: ReadableStream<Uint8Array>;
  let sipCancels = 0;
  let sipHandlerAbortReason: unknown = 'unset';
  const sipFetch = createInProcessFetch(
    {
      fetch(req) {
        req.signal.addEventListener('abort', () => {
          sipHandlerAbortReason = req.signal.reason;
        }, { once: true });
        sipSrc = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise(() => {});
          },
          cancel() {
            sipCancels += 1;
          },
        });
        return new Response(sipSrc);
      },
    },
    'echo',
  );
  const sipCtrl = new AbortController();
  sipCtrl.signal.addEventListener('abort', (event) => {
    event.stopImmediatePropagation();
  });
  const sipRes = await sipFetch('https://echo.in-process.localhost/sip-abort', {
    signal: sipCtrl.signal,
  });
  const sipReader = sipRes.body!.getReader();
  const sipRead = sipReader.read();
  const sipReason = new Error('cannot-suppress-abort');
  sipCtrl.abort(sipReason);
  await assertRejects(() => sipRead, Error, 'cannot-suppress-abort');
  assertEquals(sipSrc.locked, false);
  assertEquals(sipCancels, 1);
  assertEquals(sipHandlerAbortReason, sipReason);

  // 2. Post-headers abort with stalled cancel().
  const stalledGate = deferred<void>();
  let stalledCancels = 0;
  let stalledSrc!: ReadableStream<Uint8Array>;
  const stalledAbortFetch = createInProcessFetch(
    {
      fetch() {
        stalledSrc = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise(() => {});
          },
          cancel() {
            stalledCancels += 1;
            return stalledGate.promise;
          },
        });
        return new Response(stalledSrc);
      },
    },
    'echo',
  );
  const ctrl1 = new AbortController();
  const res1 = await stalledAbortFetch('https://echo.in-process.localhost/stalled-abort', {
    signal: ctrl1.signal,
  });
  const reader1 = res1.body!.getReader();
  const read1 = reader1.read();
  ctrl1.abort(new Error('stalled-abort-reason'));
  await assertRejects(() => read1, Error, 'stalled-abort-reason');
  // Must unlock BEFORE stalledGate resolves.
  assertEquals(stalledSrc.locked, false);
  assertEquals(stalledCancels, 1);
  stalledGate.resolve();
  await new Promise((r) => setTimeout(r, 10));

  // 3. Post-headers abort with rejecting cancel().
  let rejectCancels = 0;
  let rejectSrc!: ReadableStream<Uint8Array>;
  const rejectAbortFetch = createInProcessFetch(
    {
      fetch() {
        rejectSrc = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise(() => {});
          },
          cancel() {
            rejectCancels += 1;
            return Promise.reject(new Error('cancel-explosion'));
          },
        });
        return new Response(rejectSrc);
      },
    },
    'echo',
  );
  const ctrl2 = new AbortController();
  const res2 = await rejectAbortFetch('https://echo.in-process.localhost/reject-abort', {
    signal: ctrl2.signal,
  });
  const reader2 = res2.body!.getReader();
  const read2 = reader2.read();
  ctrl2.abort(new Error('reject-abort-reason'));
  await assertRejects(() => read2, Error, 'reject-abort-reason');
  assertEquals(rejectSrc.locked, false);
  assertEquals(rejectCancels, 1);
  await new Promise((r) => setTimeout(r, 10));

  // 4. Consumer cancel with stalled and rejecting cancel().
  for (const mode of ['stalled', 'rejecting'] as const) {
    const gate = deferred<void>();
    let cancelCalls = 0;
    let src!: ReadableStream<Uint8Array>;
    const consumerFetch = createInProcessFetch(
      {
        fetch() {
          src = new ReadableStream<Uint8Array>({
            pull(c) {
              c.enqueue(new Uint8Array([1, 2, 3]));
            },
            cancel() {
              cancelCalls += 1;
              return mode === 'stalled' ? gate.promise : Promise.reject(new Error('consumer-err'));
            },
          });
          return new Response(src);
        },
      },
      'echo',
    );
    const ctrl = new AbortController();
    const res = await consumerFetch(`https://echo.in-process.localhost/consumer-${mode}`, {
      signal: ctrl.signal,
    });
    const reader = res.body!.getReader();
    const cancelPromise = reader.cancel('consumer-done');
    assertEquals(src.locked, false);
    assertEquals(cancelCalls, 1);
    if (mode === 'stalled') gate.resolve();
    await cancelPromise;
  }

  // 5. Source pull() error propagates and unlocks underlying stream.
  let errSrc!: ReadableStream<Uint8Array>;
  const sourceErrFetch = createInProcessFetch(
    {
      fetch() {
        errSrc = new ReadableStream<Uint8Array>({
          pull(c) {
            c.error(new Error('source-read-boom'));
          },
        });
        return new Response(errSrc);
      },
    },
    'echo',
  );
  const errRes = await sourceErrFetch('https://echo.in-process.localhost/src-err', {
    signal: new AbortController().signal,
  });
  await assertRejects(() => errRes.text(), Error, 'source-read-boom');
  assertEquals(errSrc.locked, false);

  // 6. Locked and disturbed bodies fail closed with IN_PROCESS_BODY_UNUSABLE (0 foreign cancels).
  let foreignCancelCalls = 0;
  let heldReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const lockedFetch = createInProcessFetch(
    {
      fetch() {
        const body = new ReadableStream<Uint8Array>({
          pull() {},
          cancel() {
            foreignCancelCalls += 1;
          },
        });
        const res = new Response(body);
        heldReader = res.body!.getReader();
        return res;
      },
    },
    'echo',
  );
  for (const withSignal of [false, true]) {
    const init = withSignal ? { signal: new AbortController().signal } : undefined;
    const err = await assertRejects(
      () => lockedFetch('https://echo.in-process.localhost/locked', init),
      InProcessServiceError,
    );
    assertEquals(err.code, 'IN_PROCESS_BODY_UNUSABLE');
    assertEquals(err.serviceName, 'echo');
    heldReader?.releaseLock();
    heldReader = undefined;
  }
  assertEquals(foreignCancelCalls, 0);

  const disturbedFetch = createInProcessFetch(
    {
      async fetch() {
        const res = new Response('already-read');
        await res.text();
        return res;
      },
    },
    'echo',
  );
  for (const withSignal of [false, true]) {
    const init = withSignal ? { signal: new AbortController().signal } : undefined;
    const err = await assertRejects(
      () => disturbedFetch('https://echo.in-process.localhost/disturbed', init),
      InProcessServiceError,
    );
    assertEquals(err.code, 'IN_PROCESS_BODY_UNUSABLE');
  }

  // 7. Late app.fetch rejection after abort is absorbed with zero unhandled rejections.
  const lateGate = deferred<Response>();
  const lateRejectFetch = createInProcessFetch(
    { fetch: () => lateGate.promise },
    'echo',
  );
  const lateCtrl = new AbortController();
  const pending = lateRejectFetch('https://echo.in-process.localhost/late-reject', {
    signal: lateCtrl.signal,
  });
  lateCtrl.abort(new Error('caller-gave-up'));
  await assertRejects(() => pending, Error, 'caller-gave-up');
  lateGate.reject(new Error('late-handler-crash'));
  await new Promise((r) => setTimeout(r, 15));
});

Deno.test('fetch adapter refuses 301/302/303/307/308 redirects unconditionally across v1 Request and v2 (urlString, init) without global fetch', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  const originalFetch = globalThis.fetch;
  let outboundFetchCalls = 0;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    outboundFetchCalls += 1;
    return originalFetch(...args);
  }) as typeof fetch;

  try {
    for (const status of [301, 302, 303, 307, 308]) {
      let bodyCancels = 0;
      const redirectFetch = createInProcessFetch(
        {
          fetch() {
            return new Response(
              new ReadableStream<Uint8Array>({
                cancel() {
                  bodyCancels += 1;
                  return Promise.reject(new Error('redirect-cancel-boom'));
                },
              }),
              {
                status,
                headers: {
                  location: 'https://evil.example.test/steal?token=super-secret-query-value',
                },
              },
            );
          },
        },
        'orders',
      );

      // v1 Request input
      const v1Err = await assertRejects(
        () =>
          redirectFetch(new Request('https://orders.in-process.localhost/api/rpc/v1/orders/get')),
        InProcessServiceError,
      );
      assertEquals(v1Err.code, 'IN_PROCESS_REDIRECT_UNSUPPORTED');
      assertEquals(v1Err.serviceName, 'orders');
      assert(!v1Err.message.includes('super-secret-query-value'));

      // v2 (urlString, init) omitting redirect:'manual'
      const v2Err = await assertRejects(
        () =>
          redirectFetch('https://orders.in-process.localhost/api/rpc/v1/orders/get', {
            method: 'POST',
            headers: { authorization: 'Bearer v2-tok' },
          }),
        InProcessServiceError,
      );
      assertEquals(v2Err.code, 'IN_PROCESS_REDIRECT_UNSUPPORTED');
      assert(!v2Err.message.includes('super-secret-query-value'));
      assertEquals(bodyCancels, 2);
    }

    assertEquals(outboundFetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
