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

async function executeDemo(code: string) {
  const worker = workerFrom(
    (await read('examples.js')) + '\nself.onmessage=async()=>{const e=globalThis.experiments;' +
      code + '};',
  );
  try {
    return await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage({});
    });
  } finally {
    worker.terminate();
  }
}

Deno.test('Local agent spends a turn on a tool, can hit the limit and enforces caller visibility', async () => {
  const result = await executeDemo(`
   const runs=[];
   for (const steps of [1,2]){
     const a=e.orderAgent(steps);
     const out=[];
     for await (const event of a.events){
       if(event.type==='tool-result')out.push(JSON.parse(event.result.content).status);
       if(event.type==='error')out.push(event.cause.name);
       if(event.type==='text')out.push(event.delta);
     }
     runs.push([a.turns(),out]);
   }
   const m=e.mcpDesk(true);
   self.postMessage([runs,m.advertised,m.check('model'),m.check('app'),e.mcpDesk(false).check('model'),
    (await e.skills('delivery')).document.id,(await e.skills('missing')).document]);
  `);
  assertEquals(result, [
    [[1, ['Confirmed', 'AgentMaxStepsExceededError']], [2, ['Confirmed', 'Order confirmed.']]],
    ['order-status'],
    'MCP_UI_TOOL_VISIBILITY_DENIED',
    'Allowed',
    'Allowed',
    'shipping',
    undefined,
  ]);
});

Deno.test('A truncated surface keeps the prior value. Replay deduplicates and keeps host-only data private', async () => {
  const result = await executeDemo(`
 const s=e.trackingStream();s.read(false);const before=s.read(false),cut=s.read(true);
 const c=e.chatSession();c.append(2,false);const disconnected=c.read(false);c.replay();c.append(2,true);
 const after=c.read(true);
 self.postMessage([before.values,cut.values,cut.parts.some(p=>p.truncated),disconnected.seq,after.seq,
  after.host.bin,after.history[0].parts.length,after.history[0].parts[0].modelVisibleData,c.read(false).history[0].parts[0].modelVisibleData]);
 `);
  assertEquals(result, [['SO-10480', 'Packed'], ['SO-10480', 'Packed'], true, 1, 2, 'B-09', 1, {
    status: 'Packed',
  }, undefined]);
});

Deno.test('Command retries preserve a single commit and reject key reuse for changed input', async () => {
  const result = await executeDemo(`
 const run=e.commandDesk(),out=[];
 for(const args of [[1,true],[1],[1],[2]]){
   const s=await run(...args);
   out.push([s.result,s.calls,s.units,s.receipts,s.audit,s.outbox]);
 }
 const retry=e.commandDesk();await retry(1);
 out.push((await retry(1)).calls);
 self.postMessage(out);
 `);
  assertEquals(result, [
    ['rolled back', 1, 0, 0, 0, 0],
    ['applied', 2, 1, 1, 1, 1],
    ['replayed', 2, 1, 1, 1, 1],
    ['idempotency_key_reuse', 2, 1, 1, 1, 1],
    1,
  ]);
});

Deno.test('Web Push keys, DevTools versions and SDK query keys affect real operations', async () => {
  const result = await executeDemo(`
 const p=await e.pushDesk();
 self.postMessage([await p.open('laptop'),await p.open('phone'),e.consolePanel(1).decision.outcome,e.consolePanel(2).decision.outcome,
 globalThis.orderExamples.key('FR')[2].input,globalThis.orderExamples.key('CH')[2].input]);
 `);
  assertEquals(result, [null, 'SO-10480 has shipped.', 'accepted', 'window-mismatch', {
    id: 'SO-10480',
    region: 'FR',
  }, { id: 'SO-10480', region: 'CH' }]);
});

Deno.test('All chapter excerpts have matching files, type information and navigable references', async () => {
  const worker = workerFrom(
    (await read('../brand/samples.js')) +
      '\nglobalThis.presentationReport={};globalThis.tourSymbols=' + JSON.stringify(metadata) +
      ';\n' + (await read('../brand/scenarios.js')) + `
 self.onmessage=()=>{
 const a=globalThis.assets;
 const problems=[];
 for(const [id,,,,,files] of globalThis.chapters){
   if(!files)continue;
   for(const name of files.split('|')){
     if(!a.files[name])problems.push([id,name]);
     if(/\\.tsx?$/.test(name)&&(!a.symbols[name]?.tokens.some(t=>t[3])||a.symbols[name]?.length!==a.files[name]?.length))problems.push([id,name,'hover']);
   }
 }
 const catalog=a.catalog;
 if(!catalog.members.find(m=>m.name==='ai').paths.includes('ollama'))problems.push('provider');
 if(!catalog.items.find(m=>m.name==='data-table').files.includes('components/ui/data-table.tsx'))problems.push('registry');
 self.postMessage(problems);
 };`,
  );
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage({});
    });
    assertEquals(result, []);
  } finally {
    worker.terminate();
  }
});

Deno.test('The coding agent reads a trace and its own logs, and never invents a missing run', async () => {
  const result = await executeDemo(`
 const {list_runs,get_run}=globalThis.runTools;
 const {runs}= (await list_runs({status:'failed'})).value;
 const detail= (await get_run({id:runs[0].id})).value;
 const missing=await get_run({id:'job-00'});
 self.postMessage([runs.length,detail.errorMessage,detail.spans[0].durationMs,detail.logs.map(l=>l.message),missing.error.code]);
 `);
  assertEquals(result, [
    1,
    'SMTP 451 · Try again later',
    41,
    ['Mail server deferred SO-10480'],
    'run_not_found',
  ]);
});
