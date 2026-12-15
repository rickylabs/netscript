// Keep live browser examples distinct from test results captured at build time.
let revision = 0;
function evidence(k, i) {
  switch (k) {
    case 'start':
      return [
        [
          'Local call',
          'The in-process adapter sends a Web Request through the mounted service. There is no network hop.',
        ],
        [
          'HTTP call',
          'The parity tests exercise both transports. They check 401, 403, body limits, rate limits and trace propagation. They say nothing about network latency.',
        ],
        [
          'Worker',
          'A retry can repeat a side effect. The mail provider or your handler must recognize a duplicate.',
        ],
        [
          'Saga',
          'An application handler must implement ReleaseStock. The sample compensation handler only updates the saga state.',
        ],
      ][i];
    case 'sdk':
      return [
        'Type check',
        'Captured with deno check against the workspace. The corrected file is in review.ts. Remove region from input to reproduce all three errors.',
      ];
    case 'jobs':
      return [
        'Delivery policy',
        'The demo uses NetScript’s retry policy with a simulated mail server. A timeout can leave delivery uncertain. Use a stable ID to prevent a duplicate email.',
      ];
    case 'streams':
      return [
        'Replay',
        'The browser simulates a consumer. Each number stands for an opaque stream offset. Save it after applying the update. The code shows the producer.',
      ];
    case 'trace':
      return [
        'Example trace',
        'This trace uses fixed timestamps. The response marker separates work on either side of the response. A time gap alone does not establish a cause.',
      ];
    case 'ai':
      return [
        'Responsibility',
        'NetScript validates the tool input and dispatches the call. The application checks ownership. With a database, put both IDs in the query.',
      ];
    case 'cache':
      return [
        'Concurrency',
        'The example calls createSingleflight locally. The loader returns sample data. The counts describe calls to that loader, not database throughput.',
      ];
    case 'auth':
      return [
        'Policy',
        'The session is an example. Signed-in roles run through the contract authorizer in this page. The server maps an absent identity to 401 and insufficient permissions to 403.',
      ];
    case 'saga':
      return [
        'Compensation',
        'The handlers run here with a simulated timer. The sample records cancellation. An application still has to release the inventory.',
      ];
    case 'triggers':
      return [
        'Verification',
        'This shows the two outcomes of a signature check. The page has no signing secret and sends no webhook.',
      ];
    case 'service':
      return [
        'Ownership',
        'NetScript defines the builder and the CacheStore interface. The application chooses the adapter and its failure policy.',
      ];
    case 'plugin':
      return [
        'Secret handling',
        'The application supplies a boolean to the frontend helper. Sending the original secret to the browser would defeat the boundary.',
      ];
    case 'notify':
      return ['Delivery', 'This example shows channel configuration. It sends no notification.'];
    case 'ui':
      return ['Preview', 'Select the orders screen to download the full capture.'];
    case 'agents':
      return [
        'Run history',
        'These commands are for the local workspace. This page does not run them.',
      ];
  }
}
globalThis.exercise = async function () {
  const r = ++revision, k = chapter[0], i = state, ex = globalThis.orderExamples;
  const dest = $('#live');
  if (!dest) return;
  const output = (s) => {
    if (r === revision) dest.textContent = s;
  };
  try {
    if (k === 'cache') {
      const n = [1, 4, 100][i],
        reads = ex.createSingleflight({ softTtlMs: 500, staleWhileRevalidateMs: 2000 });
      let count = 0;
      await Promise.all(
        Array.from({ length: 100 }, (_, j) =>
          reads.do('orders:summary:' + j % n, async () => {
            count++;
            await Promise.resolve();
            return j % n;
          })),
      );
      if (r === revision) {
        $('.visual').innerHTML = hundred(count);
        output('100 calls / ' + count + ' loader ' + (count === 1 ? 'start' : 'starts'));
      }
    } else if (k === 'ai') {
      const data = await ex.lookup(i === 1 ? 'C-42' : 'C-17', i === 2 ? 'SO-99999' : 'SO-10480');
      if (r === revision) {
        $('.answer').textContent = JSON.stringify(data, null, 2);
        output('Local tool result');
      }
    } else if (k === 'auth') {
      if (!i) return output('No session');
      const allow = await ex.access(i === 1 ? 'customer' : 'operator');
      output(allow ? 'Authorizer allowed the call' : 'Authorizer denied the call');
    } else if (k === 'saga') {
      const def = ex.checkout,
        saga = { state: structuredClone(def.initialState) },
        placed = { type: 'OrderPlaced', payload: { id: 'SO-10480' } };
      const [timer] = def.handlers.get(placed.type)(saga, placed);
      if (i) {
        const event = i === 1
          ? { type: 'PaymentReceived', payload: placed.payload }
          : timer.message;
        const [effect] = def.handlers.get(event.type)(saga, event);
        if (effect.kind === 'compensate') {
          def.compensations.get(effect.message.type)(saga, effect.message);
        }
      }
      output('Saga state / ' + saga.state.status);
    }
  } catch (err) {
    output('Example unavailable');
    if (r === revision) $('.visual').replaceChildren();
    console.error(err);
  }
};
globalThis.boundary = function () {
  const k = chapter[0], item = evidence(k, state);
  if (!item) return '';
  const live = ['auth', 'saga', 'cache', 'ai'].includes(k);
  return (live ? '<div id="live" role="status"></div>' : '') +
    '<details class="evidence"><summary>' + item[0] + '</summary><p>' + item[1] + '</p></details>';
};
globalThis.contractChange = function (i) {
  return '<div class="diff"><code><span class="kw">const</span> input = {<br>  id: <em>\'SO-10480\'</em>,' +
    (i ? "<br>  region: <em>'CH'</em>," : '') + '<br>}</code></div>' +
    '<div class="checks">' +
    ['clients.orders.get', 'queries.orders.get', 'queryUtils.orders.get.queryKey'].map((v, j) =>
      '<div><span>' + ['Client', 'Server query', 'Browser query key'][j] + '</span><span class="' +
      (i ? '' : 'problem') + '">' + (i ? 'Pass' : j === 2 ? 'TS2741' : 'TS2345') + '</span><code>' +
      v + '</code></div>'
    ).join('') + '</div>';
};
