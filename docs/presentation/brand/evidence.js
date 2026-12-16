// Keep live browser examples distinct from test results captured at build time.
let revision = 0;
function evidence(k) {
  switch (k) {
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
        'The browser runs the contract authorizer for each signed-in role. The HTTP status codes illustrate the server response. The schema below comes from the generated OpenAPI document.',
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
        'The frontend helper wraps a boolean. Only the service needs the key itself.',
      ];
    case 'notify':
      return ['Delivery', 'This example shows channel configuration. It sends no notification.'];
    case 'ui':
      return [
        'Preview',
        'Select the screen to inspect it at full size. All four captures use the same order data.',
      ];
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
  if (!dest && k !== 'ai') return;
  const output = (s) => {
    if (r === revision && dest) dest.textContent = s;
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
      if (r === revision && dest.isConnected) {
        $('.visual').innerHTML = hundred(count);
        output('100 calls / ' + count + ' loader ' + (count === 1 ? 'start' : 'starts'));
      }
    } else if (k === 'ai') {
      await callLookup($('.lookup'), i);
    } else if (k === 'auth') {
      if (!i) return output('No session');
      const allow = await ex.access(i === 1 ? 'customer' : 'operator');
      output(allow ? 'Authorizer allowed the call' : 'Authorizer denied the call');
    }
  } catch (err) {
    output('Example unavailable');
    if (r === revision && chapter[0] === k && $('.visual')) {
      $('.visual').textContent = 'Example unavailable';
    }
    console.error(err);
  }
};
globalThis.boundary = function () {
  const k = chapter[0], item = evidence(k);
  if (!item) return '';
  const live = ['auth', 'cache'].includes(k);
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
