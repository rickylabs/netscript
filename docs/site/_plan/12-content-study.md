# 12. Content study: how to explain each part of NetScript

> [!NOTE]
> [RFC 0028](../../../rfcs/0028-fresh3-docs-platform-and-architecture.md) (#3192) supersedes the
> commitments to rewrite the documentation in `docs/content/`. This study preserves the research and
> historical measurements.

This study decides, part by part, what each documentation page must say, which code proves it, and
which picture helps. It is for the people who write, design and build the next site.

It follows the structure, word limits and grading rules in
[the docs RFC](../../../rfcs/0026-presentation-docs-grading-and-landing-revamp.md). Facts come from
the `next` branch, the 0.1.0 line. `next` still carries version `0.0.11`.

How to read the code samples:

- **Showcase** means the code is in the workspace that `netscript init northwind --from showcase`
  writes today. Some samples are shortened.
- **New** means a file we should add to the showcase. It type-checks against today's packages.

The samples in sections 2 to 8 show the API of each part with the order application, because its
source has the most parts to study. The pages themselves use the members example of
[section 9.4](#94-one-example-the-members-of-a-team). [`samples/content/`](./samples/content/) shows
nine of them finished.

## 1. Decisions in short

1. Use one example in every guide: the members of a team and their invitations, in any project.
2. Give each idea one picture and one home. Retries belong to jobs. Replay belongs to live data.
   Deadlines and undo belong to workflows. Schedules belong to triggers.
3. Show a real result next to the code: the status, the count, the file that changed.
4. Build seven interactive demos first. Everything else starts as a still picture, a table or plain
   code.
5. Teach one way to write each thing. Other forms go to the reference.
6. Write "alpha" next to the title, and say what does not work before the reader finds out.

| #  | Part                         | Visual                            | Interactive     |
| -- | ---------------------------- | --------------------------------- | --------------- |
| 1  | Contracts                    | Type thread                       | Yes, first set  |
| 2  | Services                     | Gate                              | Yes, first set  |
| 3  | Safe retries                 | Attempt timeline with counters    | Later           |
| 4  | Typed client                 | Fan-in                            | Later           |
| 5  | Pages and islands            | Island map                        | No              |
| 6  | Forms                        | Form in two states                | The form itself |
| 7  | Components and themes        | One screen, four themes           | Yes, first set  |
| 8  | Jobs                         | Attempt timeline                  | Yes, first set  |
| 9  | Python and other scripts     | Process boundary                  | No              |
| 10 | Webhooks and schedules       | Gate                              | Later           |
| 11 | Workflows                    | State path with undo              | Yes, first set  |
| 12 | Short-lived state and queues | Plain table                       | No              |
| 13 | Live data                    | Offset tape                       | Yes, first set  |
| 14 | AI tools and agent loop      | Tool-call transcript with budget  | Yes, first set  |
| 15 | Chat and generated UI        | Visibility matrix                 | Later           |
| 16 | Sign-in and sessions         | Plain table                       | No              |
| 17 | Company directory            | None                              | No              |
| 18 | Notifications                | Plain table, kind by channel      | No              |
| 19 | Database                     | File plan                         | No              |
| 20 | Traces and logs              | Trace waterfall                   | Later           |
| 21 | Starting the workspace       | Plain table, declared and running | No              |
| 22 | CLI and file ownership       | File plan                         | Later           |
| 23 | Plugins                      | Socket and plug                   | Later           |
| 24 | Docs tools for coding agents | Tool-call transcript              | No              |
| 25 | Desktop                      | Process boundary                  | No              |
| 26 | Deployment                   | Plain table                       | No              |
| 27 | Benchmarks                   | Range plot                        | CPU switch      |

**What was split, and why.** Jobs and Python scripts answer different questions: "does it survive a
restart?" and "can I keep my script?". Forms leave pages because a form changes data. Safe retries
leave services because the reader arrives with a double charge, not an API. Chat leaves the agent
loop because it is about saving and hiding data.

**What was merged, and why.** Cron, queue and key-value storage become one small page, since most
readers should use a job or a trigger. DevTools joins traces, because there is no DevTools screen to
show yet. Email, SMS and push join notifications.

## 2. Call: contracts, services and the client

### 2.1 Contracts

**Question.** "If I change one field, what else do I have to change?"

**Sentence to land.** You describe an operation once, with its input, output and access rule, and
the server, the client and the API document are derived from it.

```ts
// Showcase, shortened: contracts/commerce.contract.ts
orderLines: baseContract
  .route({ method: 'GET', path: '/commerce/orders/{id}/lines' })
  .meta({ access: { authentication: 'none' } })
  .input(z.object({ id: z.number().int().positive() }))
  .output(orderLinesSchema),

// Showcase, shortened: apps/northwind-web/lib/northwind.ts
const order = await commerce().orderLines({ id }, options);

// Showcase: apps/northwind-web/routes/(_components)/order-workflow.tsx
<span class='workspace-record-description'>{line.sku}</span>
```

**Hover.** `baseContract`, `.meta`, `.input`, `orderLines`.

**Visual: type thread.** Contract, handler and call sit in three columns, and one line joins `sku`
in all three. The current boxes-and-arrows diagram says "flow" but never shows a type.

**Interactive.** The reader renames `sku` in the contract. The handler and the page turn red. Text
can claim that the compiler finds every caller; this shows which ones.

**Failure and recovery.** `id: -1` returns 400 and the handler runs zero times. Show that response.

**Say honestly.** The thread ends at your own code. An outside caller still needs the API document.

**Pages.** `/concepts/contracts/`, `/guides/apis/define-a-contract/`,
`/guides/apis/inspect-a-contract/`.

**Cut.** The "spine" metaphors, and every sample that imports `oc` from `@orpc/contract`.

### 2.2 Services

**Question.** "How do I turn this into a running API, and who can call it?"

**Sentence to land.** A service refuses to start until you say who may call it, and it turns bad
requests away before your code runs.

```ts
// Showcase, shortened: services/orders/src/main.ts
export const serviceBuilder = createServicePreset(router, {
  auth: { public: true, reason: 'Service authentication is not configured.' },
  name: 'orders',
  version: '1.0.0',
  port: parseInt(env.PORT || '58804'),
  db: database,
  bodyLimit: { maxBytes: 1024 * 1024 },
});
if (import.meta.main) await serviceBuilder.serve();
```

**Hover.** `createServicePreset`, `auth`, `bodyLimit`, `serve`.

**Visual: gate.** One request passes checks in order. These results come from running an operation
that only operators may call, and the page should print them as they are:

| Caller or request   | Result                        | Handler runs |
| ------------------- | ----------------------------- | ------------ |
| Guest               | 401 `UNAUTHORIZED`            | 0            |
| Customer            | 403 `FORBIDDEN`, missing role | 0            |
| Body over the limit | 413 `PAYLOAD_TOO_LARGE`       | 0            |
| Invalid `id`        | 400 `BAD_REQUEST`             | 0            |
| Operator            | 200                           | 1            |

**Interactive.** Pick a caller and a body, and see where the request stops. It teaches the order of
the checks.

**Failure and recovery.** Leave out `auth` and startup throws "Service auth requires…". Show both
valid forms of the option.

**Say honestly.** Every order operation in the showcase is public.

**Pages.** `/guides/apis/` (overview), `/guides/apis/handle-a-missing-record/`.

**Cut.** Port tables and the comparison of three builders (3,545 words today).

### 2.3 Safe retries

**Question.** "The client timed out and sent the order twice. Did we do it twice?"

**Sentence to land.** A command saves the change, the reply, the audit entry and the outgoing
message in one commit, so a repeat with the same key gets the first reply back.

```ts
// New: services/orders/src/commands/reserve-stock.ts (shortened)
handle: (ctx) => {
  const { units } = ctx.envelope.input;
  ctx.tx.set(orderId, String(units));
  ctx.audit({ action: 'reserved', subject: { type: 'order', id: orderId } });
  ctx.publish({ destination: 'events', topic: 'orders.reserved', payload: { units }, codec });
  return Promise.resolve({ units });
},
```

**Hover.** `defineCommand`, `createCommandExecutor`, `idempotencyKey`.

**Visual: attempt timeline with counters.** Two attempts, and four counters below: handler, reply,
audit, message. After a lost reply all four stay at one.

**Interactive.** Later. "Lose the reply" and "Fail before commit" already exist in the tour.

**Failure and recovery.** The same key with a different body is refused. Use a new key for a new
request.

**Say honestly.** Production storage is Postgres only. The showcase defaults to SQLite. A separate
relay sends the message, possibly more than once.

**Pages.** `/guides/apis/accept-retries-safely/`.

**Cut.** Five pages, about 5,000 words, become one guide and the reference.

### 2.4 Typed client

**Question.** "How do I call my own API without writing fetch code or guessing its errors?"

**Sentence to land.** The client takes its methods, results and declared errors from the contract,
so the editor knows what can go wrong.

```ts
// New: apps/northwind-web/lib/find-order.ts
const { error, data } = await safe(orders.getById({ id: 9999 }));
if (isDefinedError(error) && error.code === 'NOT_FOUND') {
  error.data.resourceId; // typed by the contract
}
```

**Hover.** `safe`, `isDefinedError`, `error.data`, `createServiceClient`, `createSingleflight`.

**Visual: fan-in.** One hundred calls for the same product enter, and one load leaves. We ran this:
100 calls, 1 load. Errors need no picture; the hover is the proof.

**Interactive.** Later. A slider for callers and for distinct keys teaches that the key decides the
number of loads.

**Failure and recovery.** The list does not refresh after a save, because the code used `key()`, the
server cache key. Browser queries use `clientKey()`.

**Say honestly.** Grouping works inside one process, so four instances can make four loads. It comes
from `@netscript/kv`, not from the SDK.

**Pages.** `/guides/apis/call-a-service/`, `/guides/apis/share-cached-reads/`.

**Cut.** Three pages on the SDK and queries (7,479 words) that each explain the keys again.

## 3. Show: pages, forms and components

### 3.1 Pages and islands

**Question.** "What runs on the server, and what do I send to the browser?"

**Sentence to land.** The server renders the page from named parts, and only components in an
islands folder ship JavaScript.

```tsx
// Showcase, shortened: apps/northwind-web/routes/examples/orders/index.tsx
export const ordersPage = definePage()
  .withLayer('orders', OrdersView, { loader: ({ resources }) => resources.orders })
  .withLayer('ordersSummary', OrdersSummary, {
    delivery: 'defer',
    loader: loadOrdersResource,
    partial: () => '/partials/examples/orders/summary',
    partialName: 'orders-summary',
    fallback: <p role='status'>Loading orders summary…</p>,
  });
```

**Hover.** `definePage`, `withLayer`, `delivery`, `QueryIsland`.

**Visual: island map.** The orders screen in outline. Server parts are plain, the island is hatched,
and the late part is dashed. Print real sizes from the build next to each island. The guide about
slow parts uses a request waterfall instead, because its subject is time.

**Interactive.** No. Opening the real page with JavaScript off teaches more.

**Failure and recovery.** A slow part fails and shows "Section failed to load." Pass an
`errorFallback` and log the cause.

**Say honestly.** We have no published size for each island yet. Leave the number out until the
build prints it.

**Pages.** `/guides/pages/` (overview), `/guides/pages/build-a-page/`,
`/guides/pages/add-an-island/`, `/guides/pages/defer-a-slow-region/`.

**Cut.** The web section has 18 pages and about 31,000 words. Layers, partials, resources,
responses, server and Vite settings go to the reference.

### 3.2 Forms

**Question.** "How do I check input on the server without losing what people typed?"

**Sentence to land.** One schema checks the form on the server; if it fails, the form comes back
with the values and a message per field, and nothing is saved.

```tsx
// New, on the order page
.withForm('note', OrderNoteForm, {
  schema: noteSchema,
  csrf: true,
  initial: () => ({ note: '' }),
  mutate: (input) => saveNote(input),
  onSuccess: () => ({ message: 'Note saved.' }),
})
```

**Hover.** `withForm`, `mutate`, `csrf`.

**Visual: the form in two states.** Rejected and saved, side by side. A diagram would only describe
what the form shows.

**Interactive.** The form itself, working with JavaScript off.

**Failure and recovery.** "I submitted and nothing happened." The schema failed, so `mutate` did not
run. Render `errors`.

**Say honestly.** The showcase form only checks its note; it saves nothing. It must save before we
can teach it.

**Pages.** `/guides/pages/submit-a-form/`.

**Cut.** Multi-step forms and state merging (most of 3,258 words) go to the reference. There is no
`defineForm`; do not name it.

### 3.3 Components and themes

**Question.** "Are these components mine, and can they look like my product?"

**Sentence to land.** Components are copied into your app as source, and they all read the same
tokens, so one preset changes every page.

```sh
netscript ui:add button --app northwind-web
netscript ui:apply --preset studio-cloud --app northwind-web
```

**Visual: one screen, four themes.** The orders table in four presets. It proves the claim better
than a token diagram.

**Interactive.** A preset and light/dark switch on that table. It teaches that the markup stays the
same.

**Failure and recovery.** You edited `assets/tokens.css` and the next build replaced it. Edit
`tokens/semantic.tokens.json`.

**Say honestly.** NetScript ships 24 presets. One app has one preset; there is no theme per page.

**Pages.** `/guides/ui/` (overview), `/guides/ui/add-a-component/`,
`/guides/ui/change-a-component/`, `/guides/ui/change-the-theme/`, `/guides/ui/make-your-own-theme/`.
The component gallery is reference.

**Cut.** The table that compares the package with the generated app.

## 4. Work: jobs, scripts, triggers and workflows

### 4.1 Jobs

**Question.** "What happens to this work if the server restarts halfway?"

**Sentence to land.** A job waits in a queue, runs outside the request and is tried again after a
failure, so it must be safe to run twice.

```ts
// Showcase, shortened: workers/jobs/fulfil-order.ts
return defineJobHandler(payload, async (context) => {
  const order = await orders.getById({ id: context.payload.orderId }, rpcOptions);
  await context.reportProgress?.(25, `Picking items for ${order.reference}`);
  context.signal.throwIfAborted();
  // pack, take payment, ship
  return createSuccessResult({ orderId: order.id, reference: order.reference });
});
```

**Hover.** `defineJobHandler`, `context.signal`, `reportProgress`, `createSuccessResult`.

**Visual: attempt timeline.** Four attempts with waits of 1, 2 and 4 seconds between them. The last
one succeeds or goes to the list of failed jobs.

**Interactive.** Choose which attempt fails. A second row counts emails sent. The reader sees the
count reach two and understands why the handler needs a key.

**Failure and recovery.** The job passes its time limit but keeps working, because it ignores
`context.signal`. Check the signal between steps.

**Say honestly.** Delivery is "at least once". The default wait is a fixed second, so the example
must ask for growing waits to match the picture. Also, the showcase job waits up to 30 seconds for
the workflow to finish. That mixes two lessons; shorten the job before we print it.

**Pages.** `/guides/jobs/` (overview), `/guides/jobs/run-a-job/`, `/guides/ops/tune-throughput/`.

**Cut.** Two pages with 7,500 words. Teach the form above only. The `defineJob(…).build()` form and
the hand-assembled form go to the reference.

### 4.2 Python and other scripts

**Question.** "Can I run our Python script without rewriting it?"

**Sentence to land.** A task starts your script as its own process, with a time limit, retries and
saved output.

```ts
// New: workers/tasks/score-risk.ts
export const scoreRisk = defineTask('score-risk')
  .runtime('python')
  .entrypoint('tasks/score_risk.py')
  .timeout(30_000)
  .retry(3)
  .build();
```

**Hover.** `defineTask`, `.runtime`, `.entrypoint`.

**Visual: process boundary.** Worker on the left, Python on the right. Four labels cross the line:
input, last line of JSON, exit code, trace id. Still, because nothing in it changes.

**Failure and recovery.** The task succeeds but the result is empty. The script printed a log line
after its JSON. Print the result last.

**Say honestly.** Alpha. Python must be installed wherever the worker runs.

**Pages.** `/guides/jobs/run-a-python-task/`, `/concepts/process-isolation/`.

**Cut.** The concept page and the recipe repeat each other. Keep the recipe.

### 4.3 Webhooks and schedules

**Question.** "How do I start work when something happens outside my app, and ignore fakes?"

**Sentence to land.** A trigger checks the event, stores it, answers, and queues a job; it does no
work itself.

```ts
// New: triggers/payment-received.ts
export const paymentReceived = defineWebhook(
  async (event) => [enqueueJob(fulfilOrder, {
    payload: payload.parse(event.payload.body),
    idempotencyKey: event.idempotencyKey,
  })],
  {
    id: 'payments',
    path: '/api/v1/webhooks/payments',
    verifier: 'hmac-sha256',
    secretEnv: 'PAYMENTS_WEBHOOK_SECRET',
  },
);
```

**Hover.** `defineWebhook`, `enqueueJob`, `verifier`, `idempotencyKey`.

**Visual: gate.** Signature, stored, queued. A forged body stops at the first step.

**Interactive.** Later. Change one character of the body and the signature fails. The browser can
compute the real signature.

**Failure and recovery.** Every delivery is rejected. The secret is missing, or a proxy changed the
body. Check `secretEnv` first, then make the proxy pass the body unchanged.

**Say honestly.** Only webhooks, schedules and file watches run. The names `queue`, `stream` and
`manual` exist but do nothing. The showcase webhook uses `memory`, a test verifier that accepts
everything.

**Pages.** `/guides/jobs/receive-a-webhook/`, `/guides/jobs/run-on-a-schedule/`.

**Cut.** Schedules are explained in three places today. Keep only `defineScheduledTrigger` here.

### 4.4 Workflows

**Question.** "The payment never arrives. How does the order undo itself?"

**Sentence to land.** A saga is the saved progress of one order: each message moves it a step, and a
missed deadline runs the undo step you wrote.

```ts
// New: sagas/order-fulfilment/order-saga.ts (middle part)
.on<'order.placed', OrderRef>('order.placed', (saga, message) => {
  saga.state.status = 'awaiting_payment';
  return [schedule({ type: 'payment.overdue', payload: message.payload }, '15m')];
})
.on<'payment.overdue', OrderRef>('payment.overdue', (saga, message) =>
  saga.state.status === 'paid'
    ? []
    : [sagaCompensate({ type: 'stock.release', payload: message.payload })])
.compensate<'stock.release', OrderRef>('stock.release', (saga) => {
  saga.state.status = 'cancelled';
  return [];
})
```

**Hover.** `defineSaga`, `schedule`, `sagaCompensate`, `.compensate`.

**Visual: state path with undo.** Placed, awaiting payment, paid. One branch goes back through
"stock released" to cancelled.

**Interactive.** Three buttons: payment arrives, 15 minutes pass, payment arrives late. It teaches
why the overdue step checks the status first.

**Failure and recovery.** A handler calls the mail server and customers get two emails. Handlers
only change state and return messages. Move the email into a job.

**Say honestly.** The showcase saga has no deadline and no undo, which are the two reasons to use
one. `spawn()` is not implemented. Explain the `t1` label in plain words or leave it out.

**Pages.** `/guides/workflows/` (overview), `/guides/workflows/coordinate-steps/`,
`/guides/workflows/undo-and-time-out/`, `/concepts/durability/`.

**Cut.** The saga page has 5,065 words and 16 sections. Keep about 1,600 words across the three
guide pages.

### 4.5 Short-lived state and queues

A thin topic. Most readers should use a job or a trigger.

**Question.** "Where do I keep something for fifteen minutes?"

**Sentence to land.** Use the key-value store for data that may expire, a job for work, and a
scheduled trigger for time.

```ts
// New: services/orders/src/stock-hold.ts
const kv = await getKv();
await kv.set(['stock-hold', 42], { sku: 'NW-001', quantity: 2 }, { expireIn: 15 * 60_000 });
```

**Visual: plain table.** Need, use, do not use. The current "three tools in one loop" diagram makes
them look required together.

**Failure and recovery.** A second server sees an empty store, because each one fell back to local
Deno KV. Run Redis or Garnet.

**Say honestly.** Postgres can back the queue, but only if you choose it; it is never detected.

**Pages.** `/guides/data/keep-short-lived-state/`, `/guides/external-stores/`.

**Cut.** The 3,077-word page. Adapter options go to the reference.

## 5. Live data

**Question.** "How does the screen stay current, and what did I miss while I was offline?"

**Sentence to land.** A stream keeps changes in order; the browser remembers its place and asks for
what came after.

```ts
// Showcase, shortened: services/orders/src/adapters/record-activity.ts
const receipt = producer.upsert('recordActivity', {
  id: crypto.randomUUID(),
  reference: record.reference,
  verb, /* … */
});
const outcome = await receipt.completion;
if (outcome.status !== 'delivered') {
  console.error('Record saved, but activity delivery was not confirmed', outcome);
}
```

**Hover.** `createServiceStreamProducer`, `defineStreamSchema`, `receipt.completion`.

**Visual: offset tape.** Changes 40 to 45 on a tape. The connection drops after 42. On return, 43 to
45 arrive in order.

**Interactive.** A connection switch. The reader cuts it, changes three orders and reconnects. It
teaches that the page catches up without a reload and shows each change once. The tour has this
demo.

**Failure and recovery.** The order is saved but the feed does not move. The save already happened,
so never repeat it. Log the outcome and publish again.

**Say honestly.** Alpha. Real positions are opaque strings; the numbers are labels. We measured only
a small test on one machine, so print no capacity figure.

**Pages.** `/guides/live-data/` (overview), `/guides/live-data/publish-changes/`,
`/guides/live-data/show-live-rows/`.

**Cut.** 4,949 words, including the phrase "read-model fan-out".

## 6. AI

### 6.1 Tools and the agent loop

**Question.** "How do I let a model use my data without showing it everyone's?"

**Sentence to land.** The model can only ask; your server checks the request, adds the signed-in
customer itself, and stops after the number of steps you set.

```ts
// New: ai/order-status.ts
const orderStatus = defineAiTool('order_status')
  .describe('Look up the status of one of your orders')
  .parameters({
    type: 'object',
    properties: { reference: { type: 'string' } },
    required: ['reference'],
  })
  .input(z.strictObject({ reference: z.string() }))
  .server(({ reference }) => orders.find(reference, session.customerId));
```

**Hover.** `defineAiTool`, `.input`, `.server`, `createAgentLoop`, `maxSteps`.

**Visual: tool-call transcript with budget.** Question, tool call, result, answer, and a bar with
the steps left.

**Interactive.** Two switches: one step or two, and the order's owner or another customer. The first
shows an unfinished answer. The second shows `null`. Each proves a limit that text only asserts.

**Failure and recovery.** The answer stops after a tool call. The step limit was one. Raise
`maxSteps`.

**Say honestly.** Searching your own documents is thin. The package defines the interface, and the
only ready retriever is an in-memory one for tests. Production search is your code. The showcase
needs a model key and real sign-in before it answers.

**Pages.** `/guides/ai/` (overview), `/guides/ai/define-a-tool/`, `/guides/ai/run-an-agent/`,
`/guides/ai/cite-your-documents/`.

**Cut.** The table of 15 package paths, and the older `render_ui` tool.

### 6.2 Chat and generated UI

**Question.** "Will the chat survive a reload, and what can the model see?"

**Sentence to land.** The conversation is saved as a log, and values you mark host-only are removed
before the next model call.

```ts
// Current docs: routes/api/chat/[sessionId].ts
const proxy = createNetScriptChatStreamProxy({
  target: (req) => ({ sessionId: new URL(req.url).pathname.split('/').pop()! }),
});
export const handler = { POST: proxy, GET: proxy };
```

**Hover.** `createNetScriptChatStreamProxy`, `projectHistoryForModel`, `resolveChatSnapshot`.

**Visual: visibility matrix.** Rows: order total, saved address, error text, cancel button. Columns:
customer, model, embedded app. Reconnecting is already shown under live data; do not draw it again.

**Interactive.** Later. A "what the model receives" switch beside the chat.

**Failure and recovery.** A generated panel is cut off mid-stream. Keep the last complete panel and
show a retry.

**Say honestly.** Alpha for saved chat, chat components and generated UI.

**Pages.** `/guides/ai/build-a-chat/`, `/guides/ai/render-generated-ui/`.

**Cut.** Three pages, 6,511 words. Remove "the one-projection law" as a heading; say "the first
render and the live view use the same function".

## 7. People: sign-in, directory and notifications

### 7.1 Sign-in and sessions

**Question.** "How do people sign in, and how does my service know who they are?"

**Sentence to land.** One backend checks the session, and every service gets the same caller and
compares it with the access rule in the contract.

```ts
// New: contracts/versions/v1/orders.contract.ts
confirm: baseContract
  .route({ method: 'POST', path: '/orders/{id}/confirm' })
  .meta({ access: { authentication: 'required', authorization: { roles: ['operator'] } } });
```

**Hover.** `access`, `roles`, `Principal`, `createContractAuthorizer`.

**Visual: plain table.** The reader's real decision is which backend. The gate is already shown
under services.

| Backend              | Starts sign-in | Ends any session by id |
| -------------------- | -------------- | ---------------------- |
| `kv-oauth` (default) | Yes            | Yes                    |
| `workos`             | No             | No                     |
| `better-auth`        | No             | No                     |

**Failure and recovery.** Sign-in returns 502 `AUTH_PROVIDER_ERROR` with WorkOS or Better Auth. They
only check sessions created elsewhere. Use `kv-oauth`, or sign people in through the provider.

**Say honestly.** Alpha. One backend is active at a time. Put the table before the install command.

**Pages.** `/guides/auth/` (overview), `/guides/auth/sign-in-users/`,
`/guides/auth/protect-an-operation/`.

**Cut.** 9,446 words across three pages. Endpoint and type tables go to the reference.

### 7.2 Company directory

A thin topic with one guide.

**Question.** "Is this person still in the warehouse group?"

**Sentence to land.** Ask the directory when you decide, about a short list of groups, and refuse if
it does not answer.

```ts
// New: services/orders/src/warehouse-access.ts
const { memberOf, evaluatedAt } = await directory.memberOfAny(
  { user, candidateGroupIds: [warehouseGroupId] },
  { timeoutMs: 2_000 },
);
```

**Hover.** `DirectoryPort`, `memberOfAny`. **Visual.** None; one call and one answer.

**Failure and recovery.** The directory times out. Deny, and tell the person to try again.

**Say honestly.** Alpha. Active Directory and Samba work. OpenLDAP is not supported.

**Pages.** `/guides/auth/check-a-directory-group/`.

### 7.3 Notifications, email, SMS and push

**Question.** "An order shipped. Who hears about it, and how?"

**Sentence to land.** Declare each kind of notification once, with its data and its usual channels;
the inbox and the delivery work from that.

```ts
// New: contracts/notifications.contract.ts
const shipped = defineNotificationKind({
  kind: 'order.shipped',
  category: 'orders',
  severity: 'info',
  payload: z.object({ reference: z.string(), carrier: z.string() }),
});
export const notifications = defineNotificationContract({
  version: 1,
  categories: { orders: { label: 'Orders', defaultChannels: ['in_app', 'push'] } },
  kinds: [shipped] as const,
});
```

**Hover.** `defineNotificationKind`, `defaultChannels`.

**Visual: plain table.** Kinds as rows, four channels as columns. Readers will compare and copy it.

**Failure and recovery.** The message leaves, then the connection drops before a reply. The email
package returns `ambiguous`, not `failed`. Check with the provider before you send again.

**Say honestly.** There is no guide today, only reference. The plugin creates its push senders
itself. Email and SMS need an adapter and a checked address that you supply. All three packages also
work alone.

**Pages.** `/guides/notifications/` (overview), `/guides/notifications/define-a-notification/`,
`/guides/notifications/send-email-and-sms/`, `/guides/notifications/send-push/`.

**Cut.** The tour's demo of push encryption for two phones. It explains plumbing, not a choice.

## 8. Run: data, traces, files, plugins and release

### 8.1 Database

**Question.** "I added a column. What do I run, and what changes?"

**Sentence to land.** Change the model and run one command to rebuild the database client and the
checks; your API changes only when you change the contract.

```ts
// Showcase, shortened: contracts/versions/v1/orders.contract.ts
import { OrderSchema } from '@database/zod'; // generated from the model
export const OrdersOrderSchemaV1 = OrderSchema.extend(sampleFields);
```

**Hover.** `OrderSchema`, `createCrudContract`.

**Visual: file plan.** `schema.prisma` (yours), client and checks (generated), contract (yours). It
shows where the automatic part stops.

**Failure and recovery.** `netscript db init` cannot reach Postgres. Start the workspace first.

**Say honestly.** The code uses Prisma 7. There is no Drizzle support on `next`, so no page may show
Drizzle code until it ships.

**Pages.** `/guides/data/` (overview), `/guides/data/add-a-model/`,
`/guides/data/migrate-a-database/`, `/guides/data/use-a-second-database/`.

**Cut.** The explanation of plugin tables; move it to plugins.

### 8.2 Traces and logs

**Question.** "This order was slow. Where did the time go?"

**Sentence to land.** One id follows the request through the service, the queue, the job and the
script, so one picture shows every wait.

```ts
// New: workers/jobs/reprice-orders.ts
await withSpan(getJobTracer(), 'orders.reprice', async (span) => {
  span.setAttribute('northwind.order.reference', 'SO-10480');
});
```

**Hover.** `withSpan`, `getJobTracer`.

**Visual: trace waterfall.** Use a trace exported from the showcase with `deno task aspire:export`.
The tour's timings are invented, so label them or replace them.

**Interactive.** Later. Select a bar and read its log lines.

**Failure and recovery.** No traces appear. The workspace is not running, so nothing collects them.

**Say honestly.** DevTools has types and functions but no screen to open. Keep it in the reference.

**Pages.** `/guides/ops/follow-a-trace/`, `/concepts/observability/`.

**Cut.** The list of helper names for spans (most of 3,627 words).

### 8.3 Starting the workspace

**Question.** "What is running on my machine, and why did one part not start?"

**Sentence to land.** One command starts the database, the services, the plugins and the web app,
and one page shows the state of each.

```json
// Showcase, shortened: appsettings.json
"Apps": {
  "northwind-web": { "Runtime": "deno", "Type": "app", "ServiceReferences": ["orders"] }
}
```

**Visual: plain table.** What the file declares on the left, what is running on the right. A graph
hides the one fact people need: the part that is down.

**Failure and recovery.** The first start passes its time limit. The generated task allows 300
seconds; raise `ASPIRE_CLI_START_TIMEOUT`.

**Say honestly.** This uses Aspire, which needs its own CLI and the .NET SDK. Postgres and Redis
need Docker.

**Pages.** `/start/create-a-project/`, `/guides/ops/` (overview),
`/guides/ops/start-the-workspace/`.

**Cut.** The 3,970-word Aspire essay.

### 8.4 CLI and file ownership

**Question.** "Which of these 306 files are mine?"

**Sentence to land.** Each file is yours, generated or guidance, and only generated files are
replaced when you run a command again.

```ts
// Showcase: aspire/.helpers/register-services.mts, line 1
// @netscript-generated public.generate.aspire
```

**Visual: file plan.** The tree with three marks and a count for each.

**Interactive.** Later. Choose a command and see which files it would write. It must read the CLI's
own output.

**Failure and recovery.** You edited a generated file and lost the change. Its first line names the
command that wrote it. Change the settings, then run that command again.

**Say honestly.** The promise is ahead of the code. Only 31 files in the showcase carry a generated
marker, and the CLI has no list of owned files yet. Do not print the table as fact before it exists.

**Pages.** `/concepts/ownership/`.

**Cut.** The 4,560-word CLI page. The generated command reference already covers it.

### 8.5 Plugins

**Question.** "What does installing a plugin add to my app?"

**Sentence to land.** A plugin is a package that lists what it adds, such as a service, a background
process or tables, and the install command connects those parts.

```ts
// New: plugins/carrier/mod.ts
export const carrierPlugin = definePlugin('@acme/carrier', '1.0.0')
  .withService({ name: 'carrier-api', entrypoint: 'services/api/main.ts' })
  .withFrontend({ export: './frontend', framework: 'fresh' })
  .build();
```

**Hover.** `definePlugin`, `.withService`, `.withFrontend`.

**Visual: socket and plug.** The app has four sockets: process, tables, pages, settings. The plugin
fills two.

**Interactive.** Later. Select a first-party plugin and its parts appear, read from its manifest.

**Failure and recovery.** The job API answers but no job runs. The API and the worker are separate
processes. Run `netscript plugin doctor`.

**Say honestly.** Most readers install plugins and never write one. Put authoring last.

**Pages.** `/guides/plugins/` (overview), `/guides/plugins/install-a-plugin/`,
`/guides/plugins/author-a-plugin/`, `/concepts/plugins/`.

**Cut.** The table of package pairs.

### 8.6 Docs tools for coding agents

**Question.** "How does my coding agent find out what is true in my version?"

**Sentence to land.** One command gives the agent the docs for your version and tools to look at
your running app.

```sh
netscript agent init
# then, in the agent: find_guidance → get_doc (full: true)
deno doc --no-lock jsr:@netscript/service@0.1.0   # the version you installed
```

**Visual: tool-call transcript.** Reuse the component from 6.1 with a real run: `list_runs`, then
`get_run`, then the mail error. Print the limits: 50 rows, 2,000 characters.

**Failure and recovery.** The agent uses an old API name. `find_export` answers for your version.

**Say honestly.** "MCP" means three things here: the docs server above, a client for other servers,
and your own operations offered as tools. The third has metadata but no server mounts it yet.

**Pages.** `/agents/`, `/learn/with-an-agent/01/` to `03/`, `/concepts/mcp/` (the three meanings,
first line).

**Cut.** The four-part opening of the current page.

### 8.7 Desktop

A thin topic with one guide.

**Question.** "Can this also be a desktop app?"

**Sentence to land.** The same pages open in a native window, and the window calls your router
directly.

```ts
// New: apps/northwind-web/desktop.ts
const rpc = bindDesktopRpcWindow({ window, router: appRouter, context: {} });
addEventListener('unload', () => void rpc.close());
```

**Hover.** `bindDesktopRpcWindow`. **Visual.** Process boundary, reused from 4.2.

**Failure and recovery.** A dialog button does nothing in the browser. Wrap it in `DesktopOnly`.

**Say honestly.** It depends on Deno Desktop, and packaging runs for the targets you name. Native
drawing without a web page is only a proposal.

**Pages.** `/guides/pages/open-a-desktop-window/`.

### 8.8 Deployment

**Question.** "What do I ship, and what must I set up myself?"

**Sentence to land.** NetScript lists every process and the permissions it needs; you bring the
database, the cache, the secrets and the host.

```sh
# from services/orders
netscript compile src/main.ts --out dist/app --otel \
  --allow-net --allow-env=PORT --allow-read=/proc/self/limits
```

**Visual: plain table.** Target, what runs there, what you bring. Readers compare targets; a diagram
cannot.

**Failure and recovery.** Deno Deploy refuses the app. It does not allow the unstable storage the
workers use. Run `netscript deploy deno-deploy plan` first, and host the workers elsewhere.

**Say honestly.** There is no generated Dockerfile or Compose file.

**Pages.** `/guides/ops/deploy-with-containers/`, `/guides/ops/deploy-to-deno/`.

**Cut.** Process tables; `appsettings.json` already holds them.

### 8.9 Benchmarks

**Question.** "Is it fast enough for me, and can I check?"

**Sentence to land.** For each CPU size you see the range of all runs, including where NetScript is
slower.

**Visual: range plot.** One row per framework, every run as a dot. A bar hides the spread. On
phones, numbers come first.

**Interactive.** A switch for 1, 2 and 4 CPUs. The order changes between them, which is the lesson.

**Failure to prevent.** Readers compare "raw" with "everything on". Keep the two on separate plots.

**Say honestly.** The `NetScript-next` series is described as Drizzle 1.0, Hono 5, oRPC v2 and Bun.
`next` has Prisma 7, Hono 4 and oRPC 1. Label the series "prototype, not in 0.1.0", or remove it.

**Pages.** `/compare/`, `/compare/methodology/`.

**Cut.** The overlapping result views in the tour and the site become one.

## 9. Rules for every page

### 9.1 Page anatomy

Word counts exclude code, tables and diagrams, as in the RFC.

**Guide (600 words)**

| #  | Block                                   | Purpose                              | Words | Component                     |
| -- | --------------------------------------- | ------------------------------------ | ----- | ----------------------------- |
| 1  | Title                                   | A verb and a thing                   | 6     | Page meta                     |
| 2  | Facts row                               | Task, when, since, instances, status | data  | Page meta                     |
| 3  | Result                                  | What will work at the end            | 40    | Prose                         |
| 4  | Smallest code                           | Proof before explanation             | 10    | Code block with source reader |
| 5  | Files                                   | What you will touch, and who owns it | data  | Ownership matrix row          |
| 6  | Steps, 2 to 5                           | One action each                      | 300   | Step, code file tabs          |
| 7  | Picture, if behaviour changes over time | Show the part text cannot            | 30    | One visual                    |
| 8  | Verify                                  | Command and exact output             | 30    | Verify step                   |
| 9  | If it fails                             | Symptom, cause, fix                  | 110   | Result row                    |
| 10 | Limits                                  | What this does not do                | 50    | Prose                         |
| 11 | Next                                    | Up to three links                    | 24    | Docs card                     |

**Overview (400 words)**

| # | Block                      | Purpose                        | Words | Component    |
| - | -------------------------- | ------------------------------ | ----- | ------------ |
| 1 | Definition                 | Two sentences, no jargon       | 45    | Prose        |
| 2 | Use it, do not use it      | Help people leave early        | 80    | Table        |
| 3 | Smallest example           | Show the shape                 | 20    | Code block   |
| 4 | The picture for this topic | Same picture as the main guide | 25    | One visual   |
| 5 | Guides by task             | Route the reader               | 170   | Docs card    |
| 6 | Status and limits          | Alpha, missing parts           | 60    | Badge, prose |

**Concept (900 words)**

| # | Block                     | Purpose                             | Words | Component |
| - | ------------------------- | ----------------------------------- | ----- | --------- |
| 1 | Question and short answer | Useful even if they stop here       | 80    | Prose     |
| 2 | The one diagram           | Carries the model                   | 40    | Figure    |
| 3 | Three sections            | One idea each, each with an example | 600   | Prose     |
| 4 | Common wrong idea         | Correct it directly                 | 110   | Prose     |
| 5 | Do it                     | Links to guides                     | 70    | Docs card |

**Tutorial chapter (900 words)**

| # | Block                    | Purpose                 | Words | Component            |
| - | ------------------------ | ----------------------- | ----- | -------------------- |
| 1 | Goal and finished screen | Show the end first      | 60    | Figure               |
| 2 | Starting point           | Files you should have   | 40    | File tree            |
| 3 | Five to eight steps      | Type, run, see          | 560   | Step, code file tabs |
| 4 | Verify                   | Prove the chapter works | 40    | Verify step          |
| 5 | If it fails              | The two likely problems | 120   | Result row           |
| 6 | What you built           | New words, new files    | 80    | File tree            |

**The other types**

| Type                            | Blocks in order, with words                                                                                                                                                       | Components                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Docs home (900)                 | What it is 60; command with starter and theme; one feature in four files 260; included parts 190; theme 60; placement and crash 140; benchmarks 30; limits (table); next pages 60 | Code blocks, response tabs, theme picker, figures |
| First project and starter (650) | Result 40; needs 60; four steps 300; verify 60; check your version 100; failures 90                                                                                               | Step, verify step                                 |
| Project structure (650)         | One request through the processes 60; diagram; five parts 400; words learned 120; next 70                                                                                         | Orientation tile, causal trace strip              |
| Decision (700)                  | Answer 60; fits and does not fit 200; trade-offs 260; evidence 140; next 40                                                                                                       | Table, range plot                                 |
| Utility (800)                   | What this page settles 30; table or list; notes 770                                                                                                                               | Table, badge                                      |
| Reference                       | Summary 80; import line; signatures; options; errors; links                                                                                                                       | Signature, table                                  |

### 9.2 Rhythm

1. Put 60 to 150 words between two visuals. If two visuals touch, remove one.
2. One diagram per page. Guides may have none.
3. Add a heading when the reader's task changes, not when a paragraph feels long. Aim for one per
   120 to 200 words, and at most two levels below the title.
4. Use a table when the reader compares three or more things on the same points. Use prose for two.
5. Use a diagram for order, place or time: what happens next, where code runs, how long it waits. If
   the boxes have no order, use a table.
6. Use a list only for steps or for items of the same kind.
7. A caption says what to notice, in one sentence, not what the picture is.
8. Show the result directly under the code that causes it.
9. Make a visual interactive only if the reader's choice changes the result. The still version must
   make the point with JavaScript off.
10. Never draw what a screenshot of the product would show.

### 9.3 New words

Explain each word once per page, at first use, in twelve words or fewer, and link it to the
glossary. Do not use a word in a title or a card before that. Teach them in this order:

| Word      | First-use explanation                                      | First taught       |
| --------- | ---------------------------------------------------------- | ------------------ |
| Contract  | the typed description of an operation                      | Docs home          |
| Service   | the code that answers calls to a contract                  | Docs home          |
| Island    | a component that also runs in the browser                  | Project structure  |
| Job       | work that runs outside the request                         | Docs home          |
| Plugin    | a package that adds processes, tables or pages to your app | Project structure  |
| Trigger   | a rule that queues a job when something happens outside    | Jobs overview      |
| Saga      | the saved progress of one process through several steps    | Workflows overview |
| Stream    | an ordered list of changes that a browser can resume       | Live data overview |
| Task      | a script in another language, run as its own process       | Jobs overview      |
| Principal | the caller, after sign-in has been checked                 | Auth overview      |
| Aspire    | the tool that starts and watches every process             | Create a project   |

Menus use the plain name: "Workflows", not "Sagas"; "Live data", not "Streams". The glossary should
drop framework-internal words such as "archetype".

### 9.4 One example: the members of a team

Every application has people who sign in, so the reader knows the subject before the page starts.
The example runs in a project from `netscript init my-app`. The files are in
[`samples/content/example/`](./samples/content/example/).

| Thing      | Shape                                            | Where                                       |
| ---------- | ------------------------------------------------ | ------------------------------------------- |
| Member     | `id`, `name`, `email`                            | `database/sqlite/schema/schema.prisma`      |
| Invitation | `id`, `email`                                    | same file                                   |
| Role       | `admin` or `viewer`, from the session            | The sign-in backend                         |
| Contract   | `members.getById`, `members.invite`              | `contracts/versions/v1/members.contract.ts` |
| Service    | `members`                                        | `services/members/src/`                     |
| Web app    | `my-app-web`, `/members/invite`, `/members/[id]` | `apps/my-app-web/`                          |
| Job        | `send-invitation`                                | `workers/jobs/`                             |
| Agent tool | `invite_member`                                  | `apps/my-app-web/lib/invite-agent.ts`       |
| People     | Maya Rossi at Acme, `maya@acme.example`          | invented names, `.example` addresses        |

The four tutorial chapters build it: a page with the members, the invitation with its email, sign-in
and roles, and live activity.

The example carries 22 of the 27 parts. These need an addition:

| Part                                                | Addition                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| Workflow with a deadline and an undo                | An invitation that reminds after three days and expires after seven      |
| Script in another language                          | A Python task that exports the members                                   |
| Webhook and schedule                                | A signed webhook for returned mail, a daily run that expires invitations |
| Notification                                        | `member.joined`                                                          |
| Company directory                                   | A group in the in-memory directory                                       |
| Agent tools                                         | A recorded transcript, because a run needs a key                         |
| Desktop, deployment, benchmarks, themes, docs tools | None. They use the same project, and the page teaches the tool           |

A page uses another subject only where the members have no such case. The concept page on crash
recovery explains a saga with a payment, and the trace figure shows an order with four processes.

**Starters.** A starter shows a whole application, and its page belongs to that application. No
guide needs one. The order application stays in its own page, and its code is a source for the
samples above.

### 9.5 Names and voice

Write to one person. Say what happens, then why. Use the plain name in text and the code name in
code. Prefer "starts", "checks", "saves", "sends". Avoid "seam", "spine", "surface", "fan-out",
"first-class" and "by construction".

| Today                                                                                                                                            | Instead                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| "Define the public boundary once. NetScript carries it through the stack."                                                                       | "Describe an operation once. The server, the client and the API document use it."      |
| "Authentication crosses one explicit seam"                                                                                                       | "One backend checks who is calling."                                                   |
| "A stream is the read-model fan-out."                                                                                                            | "A stream sends every change to each open page."                                       |
| "a saga correlates many messages into one long-running instance"                                                                                 | "A saga keeps the progress of one process until it is done or undone."                 |
| "No arrow to the right of the versioned schema is a _copy_. Each hop is a _projection_"                                                          | "Nothing is copied. The client type comes from the contract."                          |
| "NetScript is a meta-framework: it coordinates the web layer, services, durable runtimes, and operations you would otherwise integrate by hand." | "NetScript is a TypeScript framework for a web app, its APIs and its background work." |
| "Runtimes for work that outlives a request"                                                                                                      | "Work that continues after the page has loaded"                                        |
| "Install reconciles those references into `appsettings.json`"                                                                                    | "Installing a plugin updates `appsettings.json`."                                      |

### 9.6 Reading paths

| Reader                       | Path                                                                              | Stop when they can                    |
| ---------------------------- | --------------------------------------------------------------------------------- | ------------------------------------- |
| Evaluating                   | `/` → `/why/` → `/compare/` → `/status/`                                          | Say yes or no in ten minutes          |
| First hour                   | `/start/create-a-project/` → `/start/project-structure/` → `/learn/members/01/`   | Change a field and see it on the page |
| Starting from an application | `/` → `/starters/<id>/` → the guide for the part to change                        | Run it and change one page            |
| Adding one feature           | Docs home task → one guide → its reference page                                   | Run the verify step                   |
| Operating                    | `/guides/ops/start-the-workspace/` → `/guides/ops/follow-a-trace/` → deploy guide | Find a failed job from its trace      |
| Looking up                   | Search → `/reference/<pkg>/<module>/`                                             | Copy the import line                  |
| Coding agent                 | `/agents/` → `find_guidance` → `get_doc` → `deno doc`                             | Cite the page and version it used     |

### 9.7 The first pages

| #  | Page                                    | Why now                                                        |
| -- | --------------------------------------- | -------------------------------------------------------------- |
| 1  | `/`, `/start/create-a-project/`         | Every other page assumes their result                          |
| 2  | `/start/project-structure/`             | Defines the words the rest may use                             |
| 3  | `/guides/apis/define-a-contract/`       | The main claim; tests the type thread                          |
| 4  | `/guides/apis/handle-a-missing-record/` | Tests the gate and the result row                              |
| 5  | `/guides/data/add-a-model/`             | The most common second task                                    |
| 6  | `/guides/pages/build-a-page/`           | First visible result                                           |
| 7  | `/guides/jobs/run-a-job/`               | The reason to leave a plain web framework                      |
| 8  | `/guides/workflows/undo-and-time-out/`  | Hardest idea; proves the shorter style can replace 5,065 words |
| 9  | `/guides/auth/protect-an-operation/`    | People need it before any real use                             |
| 10 | `/guides/ops/follow-a-trace/`           | Joins 4, 7 and 8 in one picture                                |
| 11 | `/why/`                                 | Easier to write honestly once 1 to 10 exist                    |
| 12 | `/agents/`                              | Needs stable pages to point to                                 |

Pages 1 to 4 use most of the shared components. Build those four in full, with design, before the
rest.

### 9.8 Imports behind the samples

| Module                                                   | Names used                                                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@netscript/contracts`, `/crud`                          | `baseContract`, `createCrudContract`                                                                     |
| `@netscript/service`, `/commands`                        | `createServicePreset`, `createContractAuthorizer`, `defineCommand`, `createCommandExecutor`, `jsonCodec` |
| `@netscript/sdk/client`                                  | `createServiceClient`, `safe`, `isDefinedError`                                                          |
| `@netscript/kv`, `/singleflight`                         | `getKv`, `createSingleflight`                                                                            |
| `@netscript/fresh/builders`, `/query`, `/ai`, `/desktop` | `definePage`, `QueryIsland`, `createNetScriptChatStreamProxy`, `bindDesktopRpcWindow`                    |
| `@netscript/plugin-workers-core`                         | `defineJobHandler`, `createSuccessResult`, `defineTask`                                                  |
| `@netscript/plugin-triggers-core/builders`               | `defineWebhook`, `defineScheduledTrigger`, `enqueueJob`                                                  |
| `@netscript/plugin-sagas-core`                           | `defineSaga`, `schedule`, `sagaCompensate`, `sagaComplete`                                               |
| `@netscript/plugin-streams-core`                         | `defineStreamSchema`, `createServiceStreamProducer`                                                      |
| `@netscript/ai/tools`, `/agent`                          | `defineAiTool`, `createToolRegistry`, `createAgentLoop`                                                  |
| `@netscript/plugin-notifications-core/contract`          | `defineNotificationKind`, `defineNotificationContract`                                                   |
| `@netscript/plugin-directory-core`                       | `DirectoryPort` (type)                                                                                   |
| `@netscript/telemetry/tracer`                            | `withSpan`, `getJobTracer`                                                                               |
| `@netscript/plugin`                                      | `definePlugin`                                                                                           |

## 10. Number of pages

| Type      |  Pages | Word limit | Words at most |
| --------- | -----: | ---------: | ------------: |
| Docs home |      1 |        900 |           900 |
| Start     |      3 |        650 |         1,950 |
| Tutorial  |      7 |        900 |         6,300 |
| Overview  |     12 |        400 |         4,800 |
| Guide     |     47 |        600 |        28,200 |
| Concept   |      8 |        900 |         7,200 |
| Decision  |      2 |        700 |         1,400 |
| Utility   |      5 |        800 |         4,000 |
| **Total** | **85** |            |    **54,750** |

The site may grow to 92 pages and 57,000 words. A table of file owners follows when the CLI can
print the list.

## 11. Where docs and code disagree

| Topic                     | Docs                                               | Code on `next`                                       | Use                                                                                      |
| ------------------------- | -------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Contract import           | `oc` from `@orpc/contract`                         | `baseContract` from `@netscript/contracts`           | Code                                                                                     |
| Service start             | `defineService`                                    | Scaffold writes `createServicePreset`                | Code                                                                                     |
| Invalid input             | Tutorial: `VALIDATION_ERROR`                       | 400 `BAD_REQUEST`, and not a declared error          | Code, or fix the code                                                                    |
| Error body                | One typed shape                                    | Sign-in, role and size errors use a second shape     | Document both                                                                            |
| Job form                  | Three forms in docs, scaffold and tour             | `defineJobHandler(schema, handler)` is generated     | Generated form                                                                           |
| File places               | `plugins/workers/jobs`                             | Showcase: `workers/jobs`                             | Showcase                                                                                 |
| Plugin name               | `worker`, `workers` and the full package name      | Showcase: `workers`                                  | `workers`                                                                                |
| Example app               | `users`, `dashboard`                               | `orders`, `<project>-web`                            | `members`, `<project>-web`                                                               |
| Order shape               | Tour: text id, `region`                            | Number id, `reference`                               | Showcase                                                                                 |
| Webhook check             | Tour: signed                                       | Showcase: accepts everything                         | Add a signed one                                                                         |
| Workflow                  | Undo is the point                                  | Showcase: no undo, no deadline                       | Extend the showcase                                                                      |
| File owners               | Six different labels                               | No list, 31 marked files                             | Name the files in each guide                                                             |
| Generated header          | "DO NOT EDIT"                                      | `aspire/apphost.mts` also says "Customize as needed" | Fix the template                                                                         |
| Operations as agent tools | Planned                                            | Metadata only                                        | Say "planned"                                                                            |
| `NetScript-next` results  | Drizzle, Hono 5, oRPC v2, Bun                      | Prisma 7, Hono 4, oRPC 1                             | Label the series as a prototype                                                          |
| Description               | "Meta-framework" in the CLI help and several pages |                                                      | The fixed sentence in [Public writing](../../architecture/doctrine/12-public-writing.md) |
| Fresh version             | Fresh 3                                            | One generated stream file says "Fresh 2.x"           | Fix the template                                                                         |
| Queue backends            | README and docs: four                              | Package comment: three                               | Four, plus a polling fallback                                                            |

## 12. What the docs kit must contain

**Visual components.** Each has a still version that works without JavaScript.

| Component                                | Used by                    | Interactive state                  |
| ---------------------------------------- | -------------------------- | ---------------------------------- |
| Type thread                              | 2.1, 8.1                   | Rename a field                     |
| Gate                                     | 2.2, 4.3                   | Pick the caller or change the body |
| Attempt timeline, with optional counters | 4.1, 2.3                   | Choose the failing attempt         |
| State path with undo                     | 4.4                        | Payment, timeout, late payment     |
| Offset tape                              | 5                          | Connection on and off              |
| Transcript with budget                   | 6.1, 8.6                   | Steps and caller                   |
| Theme preview                            | 3.3, docs home, `/create/` | Preset, light and dark             |
| Fan-in                                   | 2.4                        | Callers and keys (later)           |
| Island map                               | 3.1                        | None                               |
| Request waterfall                        | 3.1, slow parts guide      | None                               |
| Trace waterfall                          | 8.2, project structure     | Select a bar (later)               |
| Process boundary                         | 4.2, 8.7                   | None                               |
| Visibility matrix                        | 6.2                        | What the model receives (later)    |
| File plan                                | 8.1, 8.4, every guide      | Choose a command (later)           |
| Socket and plug                          | 8.5                        | Select a plugin (later)            |
| Range plot                               | 8.9                        | CPU switch                         |

The two waterfalls can share one component with different labels.

**Page components.** Page meta, code block with source reader (type on hover, file path, copy), code
file tabs, step, verify step, result row (accepted, rejected, offline), ownership matrix row, file
tree, status badge, comparison table that becomes cards on a phone, glossary hint, figure with
caption, docs card, page actions, and contract specimen.

The [design system](./15-design-system.md) has the components and the
[illustration engine](./14-illustration-engine.md) the drawings.
