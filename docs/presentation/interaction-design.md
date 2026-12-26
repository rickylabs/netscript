<a id="what-can-the-reader-change"></a>

# Values that the reader can change

The examples follow one order. Change a condition, predict the next step, then inspect the result and the code responsible for it. A reader should be able to do the first two steps with the explanatory paragraph covered.

<a id="two-failures-worth-trying"></a>

## Failures to try: a rejected receipt and a lost stream

**The receipt.** A picture of a closed envelope could mean the server accepted the message, the worker queued it, or the customer opened it. Keep the order confirmation in place throughout. Put the receipt on the worker side and send an envelope across the gap. Show rejection at the mail server. The moving marker below the failed attempt measures the wait until the next send.

Start with the server rejecting mail. Switch it to accepting while the second delay is running. The third attempt should succeed. Run the experiment again with the server accepting from the start. The handler should run once. Both runs should show one confirmed order.

The browser calls the worker package’s delay function. The transport and timer are local simulations. An explicit rejection is a different case from a timeout. A timeout may leave a worker unsure whether the provider accepted the email.

**The stream.** An update that arrived before a disconnect can arrive again. Show the server log and the browser separately. Leave applied updates visible when the connection drops. Identify the saved offset independently of the latest received update.

Send 43 and wait for it to arrive. Disconnect, send 44 and 45, then reconnect. The browser receives 43 twice. Repeat after saving 43 and compare the first replay and the duplicate count. Interrupting an update in flight should leave the saved position intact. The model uses short labels for opaque offsets and applies updates to one order.

## Follow the same order

In **Events**, start the clock. Pay while the order still has time left, then reset and let the deadline pass. In both runs the first event stays on screen. The second line changes from a scheduled timeout to the event the saga handled. The reservation slip disappears when the handler records cancellation. The inventory service would still have to act on the release request.

In **Tracing**, pause at 45 ms. The request has finished and the risk task has yet to start. Select the task and compare its start with the response line. Changing the selected span must keep the clock in place. The bars use fixed example timestamps.

In **AI tools**, switch customers. Only the session input should change. Now try supplying an extra customer ID. An unknown order returns `null` after the lookup. The extra argument fails validation before the lookup runs.

## Review tasks

| Chapter | Change to make | What to inspect |
| --- | --- | --- |
| Architecture | Move Orders from the web process to HTTP. | The process boundary moves. The typed call keeps its input. |
| SDK | Add a required region. | The client call, server query and query key need the same change. |
| Access | Try no session, a customer and an operator. | Identify where the guest and the customer stop. Expand OpenAPI to inspect the response schema. |
| Tracing | Select the risk task. | Read its start against the response marker. Bar edges must match the timestamps. |
| Sagas | Pay, then run the expiry case separately. | Distinguish a request to release stock from the inventory service actually releasing it. |
| Triggers | Compare valid and invalid signatures. | Only the verified event should reach the job. |
| Cache | Change the number of unique keys without changing the number of calls. | Predict how many loaders run. The browser counts actual loader invocations. |
| AI tools | Change the session, then ask for a missing order. | Compare the two tool outputs. Inspect which ID the session supplies. |
| Agent loop | Play with one turn, then two. | Identify the turn that returns the order status and the turn that answers the customer. |
| Generative UI | Cut the stream midway through an update. | Check the last complete delivery status against the incoming text. |
| Durable chat | Reconnect and request both fields. | Check whether the model can read the warehouse bin. Replay the same scan and count the updates. |
| MCP Apps | Call the label printer from the model, then from the app. | Identify who can print before and after changing visibility. |
| Agent skills | Choose an unmatched tag. | Check how much text the loader put in the prompt. |
| Commands | Retry after a rollback and after a lost reply. | Compare the number of handler calls and outbox records. |
| Query keys | Change the region and switch back. | Predict how many cache entries remain for the same order. |
| OpenAPI | Find the confirmation route in Scalar, then switch roles. | Check the role under `x-netscript-roles` in the downloaded schema. |
| Web Push | Open the same payload on two devices. | Check which subscription can decrypt it. |
| DevTools | Change the panel version. | Inspect the handshake before any panel renders. |
| Service layers | Change a preset, middleware order or storage adapter. | Find the smallest interface that permits the change. |
| Plugins | Toggle the signing key in Frontend. | Only `isSet` should change in the redacted handle. |
| Notifications | Switch between the order payload and delivery channels. | Identify which fields the sender supplies and which destinations come from configuration. |
| Fresh UI | Choose a second theme. | Locate the same resource and form in both captures. |
| CLI | Remove the database and compare the scaffold plans. | Find the files that appear only when you add an island to a page. |
| Components | Select a component and inspect its dependencies. | Locate the source file you would edit in your app. |
| Coding agents | Filter for a failed run and inspect it. | Match the failed delivery to its trace, then try an unknown run ID. |

## Reading a benchmark

Start with the full application at one vCPU. Select the orange square for NetScript.
Toggle **Best of two** and **Median**. Check that the range stays put.
Select the violet diamond to inspect the preview and its Drizzle data layer.
Switch to the database routes. The axes stay fixed, so follow the same point to compare
responses per second and p99. Choose **req/s** and move from one to four vCPUs.
Return to one vCPU. Switch to **List** and open Laravel PHP-FPM. Check which
runs missed the 200 requests/s target. The 64-connection test has no latency cutoff.

| Measure | Chart | Expanded list row |
| --- | --- | --- |
| Traffic | Select a point to read throughput and p99 together. Check the same stack across CPU budgets. | Compare p50 and p99 under the closed workload and each fixed request rate. |
| CPU | Read application time within the total at a fixed request rate. | Separate the request window, tail and supporting services. The total comes from the run. |
| Fixed rates | Read the two checks at 50 and 200 requests/s for each stack. | Inspect the missed threshold, busy load generator and capacity probes for each run. |
| Startup | Compare cold and warm observations and their ranges. | Distinguish the load trial from a repeated-start experiment. |
| Images | Compare footprints by square area, including shared services. | Read each scope in MiB. |
| Code | Switch from application lines to the total. The bar grows by the configuration, build and scaffold counts on the same scale. | Read the four counts and the number of source tokens. |

Switch between Laravel and Next.js in the capability comparison. Find a hosted requirement
and a paid package. Check which option the benchmark app used. The evidence label distinguishes
a documented feature from one the benchmark exercised.

## Visual rules

Use the approved mark once on the opening screen. Project an object down and left at 45 degrees. Leave the supporting surface flat. A projected button moves toward its return when pressed. Timing bars and comparison points have no projected sides, since a return would shift their apparent values.

The guided examples share the vector layers and times of the editable Figma Motion scenes. Readers can pause, scrub and slow them down. Reduced motion opens on a held frame. The live examples accept input while a request is in flight.

This is a design and implementation review. The tasks above are a protocol for observing readers. There are no participant completion times or usability scores.
