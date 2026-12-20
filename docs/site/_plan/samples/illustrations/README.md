# Interactive illustrations for the docs

Three simulations that a reader operates: background jobs, an order workflow and durable streams.
[`14-illustration-engine.md`](../../14-illustration-engine.md) explains how the engine works and how
to add an illustration. This file has the build commands, the measurements, and the source of every
rule in the simulations.

| File | What it is |
| --- | --- |
| `index.html` | All three on one page, with a dark mode switch. Self-contained. |
| `src/<id>.model.ts` | The rules, as a pure state machine. No DOM. |
| `src/<id>.view.ts` | The drawing. It reads the state and decides nothing. |
| `src/<id>.page.ts` | The words and the inline symbols. Runs at build time only. |
| `src/engine.ts` | Springs, solids, hit areas, goals, live text. Shared. |
| `src/print.*.ts` | The example of the guide. |
| `*_test.ts` | Tests of the state machines (`<id>_test.ts`) and of the drawings (`view_test.ts`, on the small fake DOM in `tools/dom.ts`). |

## Build and check

```sh
node tools/build.mjs        # writes index.html and <id>.embed.html, and prints the sizes
node tools/stills.mjs       # redraws the stills for readers without JavaScript; build again afterwards
deno test -A --no-lock *_test.ts
node tools/check.mjs        # frame times, layout, targets, keyboard, reduced motion, no JavaScript
node tools/hands.mjs        # real mouse, touch, drag and theme switch on index.html
node tools/shots.mjs        # every key state as a picture, and a contact sheet for each illustration
node tools/svg-or-canvas.mjs
```

The build needs `esbuild` 0.28. The checks need `playwright-core` and Chromium. If they are not installed next to this folder, set `ESBUILD` and `PLAYWRIGHT` to their package folders and `CHROME` to the executable. `BROWSER=firefox` or `BROWSER=webkit` runs `check.mjs` in another browser.

## Technology

**Decision: `requestAnimationFrame`, our own springs, and SVG.**

### Size

Compressed with gzip level 9 and Brotli. The whole docs page has a script budget of 40 KB, and most of it is in use. The target for the engine plus one illustration was 12 KB.

| Option | Raw | gzip | Brotli |
| --- | ---: | ---: | ---: |
| **Ours, engine + jobs** | 23,169 | **10,860** | **9,874** |
| **Ours, engine + workflow** | 21,565 | **10,059** | **9,145** |
| **Ours, engine + streams** | 17,979 | **8,602** | **7,809** |
| **Ours, engine + all three** | 44,699 | **19,759** | **17,650** |
| Motion 15.0.3, `animate` | 81,384 | 30,974 | 28,335 |
| Motion 15.0.3, `motion/mini` | 8,586 | 3,303 | 2,999 |
| Motion 15.0.3, `spring` + `motionValue` + `springValue` | 12,395 | 4,870 | 4,485 |
| Rive 2.61.0 canvas-lite, JS + WASM | 1,142,889 | 448,858 | 360,143 |
| Rive 2.61.0 canvas, JS + WASM | 2,814,007 | 1,110,701 | 888,376 |

The Motion and Rive rows contain no simulation and no drawing. Each illustration also has about 4 KB of compressed CSS and 4 to 5 KB of compressed HTML, including the stills.

### Comparison

| | Ours | Motion | Rive |
| --- | --- | --- | --- |
| Real simulation with any number of objects | Yes | Yes, with our own model on top | Limited. Objects are instances that a designer prepared in the file, and the model still has to live in our code. |
| Written and reviewed as text | Yes | Yes | No. `.riv` is a binary file. |
| Dark mode | CSS variables, no script | CSS variables | Every colour needs a binding or a second artboard. |
| Screen reader and keyboard | HTML buttons, a range input, live text | The same, we write it | One canvas. The semantics overlay is optional and off by default, so we would write the HTML anyway. |
| Without JavaScript | The same SVG markup in the page | The same, we write it | Needs separate images. |

Motion's small entry point animates one element to one target. Our objects change target in flight, change height, press down on landing and share a paint order. With Motion we would still write that part, so the 3 to 5 KB would come on top.

**What Rive would mean for us.** A `.riv` file is made in Rive's own editor. Every change to a shape or a timing needs a person with that editor and an account. Reviewers see a binary diff. Agents cannot edit the file in the repository. The runtime alone is nine times the script budget of the whole page. Rive fits a fixed, hand-animated character. It does not fit a simulation with rules that we need to test.

### SVG or canvas

Same solids, same motion, main-thread time per frame at a device pixel ratio of 2 (`tools/svg-or-canvas.mjs`):

| Solids moving at once | SVG | Canvas |
| ---: | ---: | ---: |
| 12 | 0.57 ms | 1.26 ms |
| 40 | 0.98 ms | 2.23 ms |
| 160 | 3.08 ms | 5.69 ms |
| 600 | 6.80 ms | 17.46 ms |

This is headless Chromium without a GPU, so canvas drawing runs on the main thread. A GPU would help canvas. Our busiest moment has 35 solids (streams), where both are fast enough. SVG wins on the other points: it stays sharp at any zoom and print size, it takes the theme from CSS, its text is text, and the same markup is the still for readers without JavaScript.

## Frame times

Measured in a busy moment in real time: 16 invitations in one second; four orders, two payments and a clock jump; a stream of 25 updates with a cut, a reconnect and a reload.

| | Script, median | Script, p99 | Script, longest | All main-thread work, mean |
| --- | ---: | ---: | ---: | ---: |
| Jobs | 0.4 ms | 1.3 ms | 1.9 ms | 1.6 ms |
| Workflow | 0.4 ms | 1.5 ms | 12.6 ms | 1.7 ms |
| Streams | 0.5 ms | 1.1 ms | 1.7 ms | 1.9 ms |
| Jobs, CPU slowed 4 times | 1.6 ms | 5.0 ms | 8.2 ms | 6.9 ms |
| Workflow, CPU slowed 4 times | 1.7 ms | 4.1 ms | 7.5 ms | 6.2 ms |
| Streams, CPU slowed 4 times | 1.7 ms | 4.0 ms | 5.2 ms | 6.6 ms |

In all six runs the time between frames is 16.7 ms at the median and 16.8 ms at p99. One of the 307 workflow frames took 12.6 ms.

## Facts

Lines refer to `origin/next` at `3b6381ac2`.

### Background jobs

The numbers are those of the Redis and Garnet queue, which is what the CLI configures unless another provider is set (`packages/cli/src/kernel/adapters/config/infrastructure/infrastructure-resolvers.ts:156-160`). Detection order is RabbitMQ, Redis, Deno KV (`packages/queue/factory/create-queue.ts:150-163`).

| Rule in the simulation | Proof |
| --- | --- |
| The job is in the queue before the caller gets its answer. | `plugins/workers/services/src/routers/jobs.ts:129-153`, `packages/queue/adapters/redis.adapter.ts:127` |
| A worker takes the oldest job. The stored message stays in a processing list. | `packages/queue/adapters/_redis-lease-script.ts:55-92`, `_redis-lease.ts:73-84` |
| One job at a time by default, set with `WORKERS_CONCURRENCY`. | `plugins/workers/src/runtime/concurrency.ts:12,22`, `plugins/workers/worker/worker.ts:127` |
| Visibility timeout of 60 s, renewed every 20 s while the job runs. | `plugins/workers/worker/delivery-lease.ts:3-4,41-46` |
| 1 s of grace before an expired lease is taken back. Five deliveries at most. | `packages/queue/adapters/_redis-lease-state.ts:61-63`, `_redis-lease-script.ts:99-100` |
| The expired message goes to the back of the queue. A running listener does this, checked every second or faster. | `_redis-lease-script.ts:99-129`, `redis.adapter.ts:193-197`, `_redis-lease.ts:156-190` |
| The same worker retries within one delivery. | `packages/plugin-workers-core/src/runtime/job-retry.ts:17-30`, `plugins/workers/worker/job-execution.ts:28-57`, `plugins/workers/README.md:171-173` |
| Default: three retries, fixed delay of 1 s, at most 300 s. | `packages/plugin-workers-core/src/domain/job-retry-policy.ts:8-12,74-92` |
| Exponential backoff: 1, 2, 4 s. | `job-retry-policy.ts:111-112` |
| After the last attempt the job is stored as a dead letter, then acknowledged. | `plugins/workers/worker/job-dispatcher.ts:245-264`, `job-dead-letters.ts:22-59`, `plugins/workers/README.md:167` |
| The result is saved, then the message is acknowledged and removed. | `job-dispatcher.ts:219-243`, `_redis-lease-script.ts:114-117` |
| After a crash the job runs from the beginning. | `job-retry.ts:17-30`, `packages/plugin-workers-core/src/stores/kv-worker-idempotency-store.ts:311-319` |
| On a normal shutdown the running job has 19 s (25 s in total, 5 s for cleanup, 1 s to settle). | `packages/plugin-workers-core/src/shutdown/worker-lifecycle.ts:41-67`, `plugins/workers/worker/worker.ts:313-367` |
| Delivery is at least once. Effects need a stable key. | `plugins/workers/README.md:145-147,171-173` |

### Order workflow

| Rule in the simulation | Proof |
| --- | --- |
| The state is saved first. The timer is sent after that. | `packages/plugin-sagas-core/src/runtime/saga-engine.ts:477-494,612-637`, `adapters/saga-bus-bridge.ts:184-212,385-404` |
| The saga store is durable by default: Deno KV, or the database through Prisma. | `plugins/sagas/src/runtime/create-durable-saga-runtime.ts:146-157` |
| A timer is a message with a due time in its own queue, polled every second. | `plugins/sagas/src/runtime/saga-runner.ts:125-130`, `saga-delivery.ts:294-318`, `packages/queue/adapters/kv-polling.adapter.ts:186,320-342` |
| A due timer goes to the end of the normal message queue. | `saga-delivery.ts:235-244` |
| State survives a restart. | `plugins/sagas/src/runtime/durable-saga-restart_test.ts:16-46` |
| Payments are accepted while the process is down. | `saga-delivery.ts:108-123` |
| Paying does not cancel the timer. The handler checks the status. | `saga-delivery.ts:236-239,275-291` |
| Compensation runs the handler you wrote. | `packages/plugin-sagas-core/src/runtime/saga-compensator.ts:164-201`, `saga-bus-bridge.ts:254-328` |
| A late message still reaches its handler. The final status stays. | `packages/plugin-sagas-core/src/domain/saga-status.ts:28-34`, `saga-engine.ts:357-463` |

### Durable streams

| Rule in the simulation | Proof |
| --- | --- |
| The offset is opaque and must not be parsed or incremented. | `packages/plugin-streams-core/src/domain/sse-contract-v1.ts:25-26` |
| Data waits until its control frame. The update and its offset are applied together. | `packages/sdk/src/client/stream-source/internal/replay-buffer.ts:34-66` |
| A reconnect sends the last committed offset. | `packages/sdk/src/client/stream-source/application/fetch-stream-source.ts:97-110,199-203` |
| Retry after 1 s, doubled up to 30 s, reset after a commit. | `fetch-stream-source.ts:242-277`, `internal/settings.ts:60,78-81` |
| The offset is in the memory of the page. A reload starts from the beginning. | `fetch-stream-source.ts:36-38` |
| Rows are replaced by key, so a repeated update gives the same result. | `packages/sdk/src/client/stream-collection/application/create-stream-collection.ts:93-116` |

### Simplifications

- **Jobs.** Deno KV and RabbitMQ have other timings. The time to take, pack and send is made up; it has no counterpart in the code.
- **Jobs.** While a lease runs out, the clock runs faster and the drawing says "Fast forward".
- **Jobs.** "Long job" makes a job take about 70 s, which is longer than one lease, so that the renewal every 20 s can be seen. The 70 s are made up.
- **Workflow.** Payments and timers come from two queues. The real order between them is not guaranteed when both are due at the same moment. The drawing handles them in order of arrival.
- **Workflow.** A message that was being handled during a crash returns at once in the drawing. The real queue returns it when its lease expires.
- **Workflow.** There is a gap in the code that the drawing does not show: a crash between saving the state and sending the timer can lose the timer when the message has an idempotency key (`saga-engine.ts:374-399`).
- **Streams.** Each update is its own batch. Real batches can hold several.
- **Streams.** The stream server keeps its data in memory unless `STREAMS_DATA_DIR` is set (`plugins/streams/services/src/durability.ts:33-40`). The drawing cuts the connection and does not restart the server.
- **Streams.** The client also treats 30 s of silence as a lost connection (`settings.ts:74`). The Fresh adapter uses other waits: five retries, 100 ms doubled up to 5 s (`packages/fresh/src/runtime/streams/stream-db-recovery-adapter.ts:60-62`).

## States and how they look

| State | Look |
| --- | --- |
| Waiting | Paper face, grey sides |
| Running or in transit | Orange sides. A running job fills with ink along a 45 degree edge. |
| Leased | Flat, dashed outline with "leased". With a countdown once the worker is gone or the job runs long, and "grace" in the second after 0:00. |
| Lease renewed | A small orange mark goes from the worker to the leased message, which gets an orange outline for 0.9 s. The countdown returns to 1:00. |
| Saving the result | "Saving result" in the worker, after the email |
| Collapsed stack | A plate with the number of hidden cards, such as +10 |
| Failed attempt | Red outline and a cross. The failed envelope stays behind the worker. |
| Retrying | Amber outline and a return arrow, with a bar for the backoff |
| Completed | Solid ink face with a check |
| Dead letter | Red, in its own tray, with a cross in a box. The same boxed cross ends its row in the timeline. |
| Lost | Red, cut from corner to corner, the halves move apart and fade |
| Duplicate email | Two envelopes, the upper one red, with ×2 |
| Email with key | Envelope with a small key |
| Skipped email | Flat envelope with a dashed outline and "skip", above the first one for 3 s |
| Due timer being handled | An orange line from the process to the saved order, and "Reads state" in the process |
| Refund | The coin stops above Pay for 2.2 s, with the word "Refund" |
| Worker or process down | Dashed outline, no height |
| Order unpaid, overdue, shipped, cancelled, paid late | Dashed ink, dashed amber, solid ink, dashed grey, dashed red |
| Timer, overdue timer | Grey flag, amber flag |
| Update read, unread | Flat in the stream, raised from the stream |
| Connection live, cut, restored | Orange line, grey line with a 45 degree gap, grey line without a gap |

## What the tests prove

50 tests: 41 on the models, 6 on the drawings and 3 on the example of the guide.

- Retry waits, lease time, grace, delivery limit and reconnect waits match the numbers above.
- No job is lost in 300 random runs. Every item and every payment is accounted for in 300 random runs. The page ends with the same counts as the shop in 300 random runs.
- The same seed and actions give the same run. The size of the clock steps does not change the result.
- A long job renews its lease after 20, 40 and 60 s and ends on its first attempt. A message returns 1 s after its lease has run out.
- The failed envelope leaves the stage when the queue is empty. The box follows its card. Start over clears the waiting speech and the speed. At most three updates are in the air. Reduced motion has no movement between frames. A skipped email stays for 3 s.

`tools/check.mjs` proves in a browser, at 744, 358 and 320 px: the height of the page never changes in 400 random actions, nothing leaves the page, every target is at least 44 px, every control works with the keyboard and shows its focus, live text is announced, reduced motion puts objects in place at once, and the still is there without JavaScript.

## Limits

- Tested in Chromium only. Firefox 1543 and WebKit 2359 from Playwright do not start on this machine: `libgtk-3.so.0` and `libgstreamer-1.0.so.0` are missing.
- Not tested with a real screen reader. The check reads the live region and the names of the controls.
- Touch is tested with simulated events, not on a phone.

## Next

1. Test in Safari on an iPhone and in Firefox, then with VoiceOver and NVDA.
2. Split the engine from the illustrations, so that a page with two of them loads it once, and load each when it comes near the viewport.
3. Generate the numbers in `RULES` from the packages, so that a changed default fails a test.
4. Let a reader copy a link to their run. A run is a seed and a list of actions, so it fits in a URL.
