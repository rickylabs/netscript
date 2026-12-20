<!-- role: eyebrow -->
Background processing

<!-- role: title -->
# Background jobs and crash recovery

<!-- role: lede -->
A job is a TypeScript function that a worker process runs from a queue. Delivery is at least once. If a worker dies, another worker runs the whole function again, including steps that already succeeded.

<!-- role: section -->
## Processes and storage

<!-- role: body -->
Your service or web app calls `workers-api`. That process writes a message to the `jobs` queue and returns. The `workers` process claims the message and calls your function.

<!-- role: body -->
The queue, the run records and the idempotency keys share one Redis-compatible store. A run writes nothing to your database unless your code does.

<!-- role: table -->
| State | Location | Local cache restarts, default | With `DataPath` |
| --- | --- | --- | --- |
| Your tables | SQLite or PostgreSQL | Kept | Kept |
| Queued job | Garnet or Redis | Lost | Kept |
| Run record | Garnet or Redis | Lost | Kept |
| Saga state | Garnet or Redis, or SQL tables with `NETSCRIPT_SAGA_STORE=prisma` | Lost, or kept in SQL | Kept |

<!-- role: callout -->
**Local Garnet keeps its data in memory.** We queued a job with no worker running and restarted Garnet. `workers-api` had returned `triggered: true`. The job did not run. Set `NetScript.Cache.garnet.DataPath` in `appsettings.json`, then run `netscript generate aspire`.

<!-- role: margin-note -->
With `DataPath` set, we repeated the test and the job ran after the restart. Garnet flushes each write to disk before it responds, so writes take longer.

<!-- role: section -->
## Delivery guarantees

<!-- role: table -->
| Property | NetScript | Your code |
| --- | --- | --- |
| Delivery | At least once. After five deliveries without a result, the message goes to the queue's dead letter list. | Make each external effect safe to repeat. |
| Order | Claims are first in, first out. A redelivered job goes to the back of the queue. | Use a saga when step two needs step one. |
| Idempotency | One key per message. After a success the worker refuses the same key for 24 hours. | Send a business key to the payment provider or mail server. |
| Atomicity | None between your effect and the queue. | Use the command outbox to commit a job request with your database write. |
| Isolation | Jobs in one worker share a process and an event loop. | Move CPU-bound work to a task, which runs as a subprocess. |

<!-- role: section -->
## A crash during a job

<!-- role: body -->
The worker claims a message with a 60-second lease and renews the lease every 20 seconds. A dead worker stops renewing. One second after the lease expires, the queue offers the message to another worker.

<!-- role: figure -->
<!-- draw: one horizontal time axis with five numbered crash points on a job's life. Blocks in order: "Queue write", "Waiting", "Handler runs" (with a smaller block inside labelled "Mail server accepts"), "Success recorded", "Message acknowledged". Below the axis, a lease bar that starts at the claim, with ticks every 20 s. States: the reader picks a crash point 1 to 5; the axis breaks there, a 61 s gap appears, and the second run is drawn in full. At point 4 the second mail request is marked "same key". At point 5 the second run is empty and labelled "handler skipped". -->
Five crash points: 1 before the queue write returns, 2 while the job waits, 3 during the handler, 4 after the mail server accepts, 5 after success is recorded.

<!-- role: caption -->
Points 3 and 4 leave the same data in the queue. The first mail request appears only in the mail server's log.

<!-- role: table -->
| The process dies | The store holds | After recovery |
| --- | --- | --- |
| 1. Before the queue write returns | Unknown to the caller | The caller gets an error or a timeout. The job may still run. |
| 2. While the job waits | The message | The next free worker claims it. |
| 3. During the handler | The message, a lease and a run marked `running` | The handler starts again from its first line. |
| 4. After an external effect | The same as 3 | The handler repeats the effect. |
| 5. After success is recorded | The applied key | The worker skips the handler and acknowledges the message. |

<!-- role: body -->
We killed a worker while its request to a mail server was open. The job ran again 61 seconds later and repeated the request. The first run record still says `running`, because no process was left to close it.

<!-- role: section -->
## Idempotency keys

<!-- role: body -->
Give the receiving system a key it can recognise. The ID of the invitation works, because each invitation has one email.

<!-- role: code -->
<!-- file: workers/jobs/send-invitation.ts (excerpt) | focus: line 3 | point at: Idempotency-Key -->
```ts
const response = await fetch('http://localhost:8025/send', {
  method: 'POST',
  headers: { 'Idempotency-Key': `invitation-${payload.id}` },
  body: JSON.stringify({ to: payload.email, subject: 'Join your team on Acme' }),
  signal,
});
```

<!-- role: result -->
```text
14:40:03.909 invitation-abc4aef2 sent
14:41:05.298 invitation-abc4aef2 repeat, not sent again
```

<!-- role: caption -->
A test mail server's log, with the key shortened. We killed the worker between the two requests.

<!-- role: margin-note -->
`triggerJob` accepts no key, so two calls queue two runs. A webhook trigger passes its event ID as the key for the job it queues.

<!-- role: section -->
## Retries and timeouts

<!-- role: body -->
The worker retries inside one delivery. It counts attempts in memory, so a crash resets the count. An attempt that times out is not retried.

<!-- role: body -->
After the last attempt the worker stores a dead letter with the payload, the error and the attempt count. Then it acknowledges the message. A payload that fails the job's schema uses up the same retries, because the jobs API stops checking payloads after its first restart.

<!-- role: table -->
| Setting | Default | Option |
| --- | --- | --- |
| Retries after the first attempt | 3 | `retry.maxRetries` on the handler, 0 to 100 |
| Wait between attempts | 1,000 ms, fixed | `retry.delayMs`, `retry.backoff` |
| Longest wait | 300,000 ms | `retry.maxDelayMs` |
| Timeout per attempt | 300,000 ms | `workers.jobs[].timeout` in `netscript.config.ts` |
| Jobs at once in a worker | 2 in a new project | `WORKERS_CONCURRENCY` |
| Memory of applied keys | 24 hours | `NETSCRIPT_WORKERS_IDEMPOTENCY_APPLIED_TTL_MS` |
| Finished run records | 3 days | `retention.kvRetentionDays` |
| Graceful stop | 25,000 ms | `drainTimeoutMs` |

<!-- role: margin-note -->
A job listed in `netscript.config.ts` without `timeout` gets 60,000 ms. An unlisted job gets 300,000 ms. Set the value when you add the entry.

<!-- role: section -->
## Worker shutdown

<!-- role: body -->
On `SIGTERM` the worker stops claiming messages and gives running jobs 19 seconds. It then aborts `context.signal`, allows 5 seconds for cleanup and returns unfinished messages to the queue. This handback does not use up a delivery. The whole process can take 35 seconds to exit. Kubernetes kills a pod after 30 by default, so raise `terminationGracePeriodSeconds`.

<!-- role: section -->
## Sagas

<!-- role: body -->
A saga is a typed state object with one handler for each message type. The saga saves its state between messages. A replacement worker can read the reservation ID even if the original process stopped before payment finished.

<!-- role: body -->
NetScript writes the new state, the transition and the message key in one atomic operation. It sends timers and follow-up messages after that write.

<!-- role: callout -->
**A crash between those two steps loses the timer.** In a test that stopped the saga there, the order stayed in `awaiting payment` with no 15-minute timer, and a second delivery with the same key did not create one. Add a scheduled trigger that finds orders past their payment deadline.

<!-- role: section -->
## Limits

<!-- role: body -->
- Deno KV rejects a queue payload above 65,536 bytes. Queue an ID and load the rest in the job.
- The jobs API accepts `priority`. The Redis and Garnet queue ignores it.
- NetScript stores `maxConcurrency` with the job and does not enforce it. Use `WORKERS_CONCURRENCY`.
- `workers-api`, `sagas-api`, `triggers-api` and `streams` accept requests without a session. Keep them on a private network.
- No command or HTTP endpoint lists dead letters. Read them with `Worker.deadLetters.list()` and queue one again with `Worker.deadLetters.reprocess()`.

<!-- role: section -->
## Operation

<!-- role: body -->
The `workers` process serves `/health`. It returns 503 until the job registry and the store are ready.

<!-- role: result -->
```json
{
  "state": "ready",
  "registryReady": true,
  "dependencyReady": true,
  "restartCount": 0,
  "lastFatalError": null,
  "deadLetters": { "available": true, "depth": 0 }
}
```

<!-- role: body -->
Alert when `deadLetters.depth` rises above zero, and when a run stays `running` for longer than its timeout. A trace contains `queue.enqueue`, `queue.dequeue` and `job.execute` spans. The worker also reports `netscript.worker.jobs.failed` and `netscript.worker.job.duration`.

<!-- role: section -->
## Cost

<!-- role: body -->
Jobs add two processes, `workers-api` and `workers`, and a Redis-compatible store. The worker also needs the `streams` service and exits at startup without it. Each trigger is one HTTP call and one queue write.

<!-- role: section -->
## Alternatives

<!-- role: table -->
| Requirement | Use |
| --- | --- |
| The caller needs the result | A service operation |
| Several steps, a deadline or an undo | A saga |
| Python, .NET or CPU-bound work | A task |
| The job must commit with your database write | The command outbox |

<!-- role: next -->
- [Run a background job](guide-run-a-job.md)
- [Define a contract operation](guide-define-contract.md)
- [Service client reference](reference-service-client.md)
