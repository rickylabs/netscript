import { assert, assertEquals, assertStringIncludes } from '@std/assert';

const read = (file: string) => Deno.readTextFile(new URL(file, import.meta.url));
const html = await read('index.html');
const samples = new Map(Array.from(
  html.matchAll(/<div data-file="([^"]+)">\s*<pre[^>]*>([\s\S]*?)<\/pre>/g),
  (m) => [
    m[1],
    m[2].replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll(
      '&amp;',
      '&',
    ),
  ],
));
function workerFrom(code: string): Worker {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  const worker = new Worker(url, { type: 'module' });
  worker.addEventListener('message', () => URL.revokeObjectURL(url), { once: true });
  return worker;
}
type SymbolInfo = [number, number, string, string?, string?];
type Example = { length: number; tokens: SymbolInfo[] };
const json = (await read('editor-data.js')).match(/globalThis.tourSymbols=([\s\S]+);\s*$/);
assert(json);
const metadata: Record<string, Example> = JSON.parse(json[1]);

Deno.test('Every read-only TypeScript example has ordered syntax tokens and Quick Info', async () => {
  assert(!/textarea|contenteditable|edit-source|remove-region/i.test(html));
  assert(!/textarea|contenteditable|new Worker/i.test(await read('editor.js')));
  const names = Array.from(samples.keys()).filter((key) =>
    !['Workspace', 'Aspire', 'MCP tools', 'Quickstart'].includes(key)
  );
  assertEquals(Object.keys(metadata), names);
  assertEquals(names.length, 26);
  for (const name of names) {
    const source = samples.get(name)!;
    const example = metadata[name];
    assertEquals(example.length, source.length, name);
    let last = 0;
    assert(example.tokens.some((t) => t[3]), name);
    for (const [offset, len, tag, signature] of example.tokens) {
      assert(offset >= last && len > 0 && offset + len <= source.length, name);
      last = offset + len;
      assert(['kw', 'literal', 'type', 'fn', 'id', 'string', 'key', 'param'].includes(tag), tag);
      if (signature) assert(!/\/home\/|\/packages\/|: any$/.test(signature), name);
    }
  }
});
function hover(file: string, symbol: string) {
  const source = samples.get(file)!;
  const token = metadata[file].tokens.find(([start, len]) =>
    source.slice(start, start + len) === symbol
  );
  assert(token?.[3], file + ' / ' + symbol);
  return token[3];
}
Deno.test('Inspect the SDK input, inferred output, saga state and Python task', () => {
  assertStringIncludes(hover('http.ts', 'get'), 'region: string');
  assertStringIncludes(hover('http.ts', 'order'), 'total: number');
  assertStringIncludes(hover('saga.ts', 'defineSaga'), 'order-fulfilment');
  assertStringIncludes(hover('saga.ts', 'OrderState'), 'awaiting-payment');
  assertStringIncludes(hover('job.ts', 'sendReceipt'), 'send-receipt');
  assertStringIncludes(hover('task.ts', 'defineTask'), 'score-risk');
  assertStringIncludes(hover('settings.ts', 'createRedactedSecretHandle'), 'RedactedSecretHandle');
});
Deno.test('The restored service includes rate limiting, a Fresh form and the scheduled import', () => {
  assertStringIncludes(samples.get('main.ts')!, '.withRateLimit(');
  assertStringIncludes(samples.get('orders.tsx')!, ".withForm('checkout'");
  assertStringIncludes(samples.get('schedule.ts')!, "cron: '0 2 * * *'");
  assertStringIncludes(samples.get('directory.ts')!, 'ldaps://');
});

Deno.test('The tour uses the generated confirmation schema and the published trace fixture', async () => {
  const data = JSON.parse(
    (await read('../brand/samples.js')).split('globalThis.presentationSamples=')[1].trim().slice(
      0,
      -1,
    ),
  );
  assertEquals(data.openapi, JSON.parse(await read('orders.openapi.json')));
  assertEquals(data.spans, JSON.parse(await read('../brand/spans.json')));
  assertEquals(data.spans[5][2] - data.spans[0][3], 25);
});

Deno.test('The reservation has one terminal state and the tool validates extra arguments', async () => {
  const worker = workerFrom(
    (await read('examples.js')) + '\n' + (await read('../brand/processes.js')) + `
self.onmessage = async () => {
  const { checkout, checkExtraArgument } = globalThis.orderExamples;
  const reserve = () => globalThis.reserveOrder(checkout, 'SO-10480');
  const early = reserve(), deadline = reserve(), expired = reserve();
  early.pay(899);
  early.expire();
  deadline.pay(900);
  deadline.expire();
  expired.expire();
  expired.pay(0);
  self.postMessage([early.status, deadline.status, expired.status, reserve().status,
    await checkExtraArgument('C-42','SO-10480')]);
};`,
  );
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage({});
    });
    assertEquals(result, [
      'paid',
      'cancelled',
      'cancelled',
      'awaiting-payment',
      'ToolInputValidationError',
    ]);
  } finally {
    worker.terminate();
  }
});

Deno.test('The offline browser bundle exercises contracts, session-scoped tools and the installed plugin', async () => {
  const worker = workerFrom(
    (await read('examples.js')) + `
self.onmessage=async()=>{
  const {access,lookup,hooks,checkout}=globalThis.orderExamples;
  const context={state:structuredClone(checkout.initialState)};
  const [hold]=checkout.handlers.get("OrderPlaced")(context,{type:"OrderPlaced",payload:{id:"SO-10480"}});
  const [timeout]=checkout.handlers.get(hold.message.type)(context,hold.message);
  checkout.compensations.get(timeout.message.type)(context,timeout.message);
  const paid={state:structuredClone(checkout.initialState)};
  checkout.handlers.get("OrderPlaced")(paid,{type:"OrderPlaced",payload:{id:"SO-10480"}});
  checkout.handlers.get("PaymentReceived")(paid,{type:"PaymentReceived",payload:{id:"SO-10480"}});
  const late=checkout.handlers.get(hold.message.type)(paid,hold.message);
  self.postMessage([[1,2,3,4,5].map(globalThis.orderExamples.receiptDelay), await lookup('C-17','SO-99999'), await access("viewer"),await access("operator"),await lookup("C-42"),await lookup("C-17"),hooks.contributions.frontend.export,context.state.status,paid.state.status,late,globalThis.orderExamples.createRedactedSecretHandle(true).isSet]);
};`,
  );
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage({});
    });
    assertEquals(result, [
      [1000, 2000, 4000, 8000, 16000],
      null,
      false,
      true,
      null,
      { status: 'Confirmed' },
      './frontend',
      'cancelled',
      'paid',
      [],
      true,
    ]);
  } finally {
    worker.terminate();
  }
});
