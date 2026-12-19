<!-- role: eyebrow -->
Quickstart

<!-- role: title -->
# Run the order starter

<!-- role: lede -->
The order starter is a sample app with an orders page, a service and background jobs. Create it, fulfil one order, then follow that order through seven processes in the Aspire trace.

<!-- role: meta -->
Install Deno {{version.deno}}, the Aspire CLI and the .NET SDK. The starter uses SQLite. PostgreSQL requires Docker.

<!-- role: margin-note -->
Aspire starts Garnet, the local queue and cache, in a container. Without Docker it runs the .NET tool instead.

<!-- role: section -->
## Create the project

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: --from showcase | theme: Studio Utility -->
```bash
deno run -A jsr:@netscript/cli@{{version}} init my-app --from showcase --yes
```

<!-- role: body -->
The starter ships inside the CLI. The command writes the web app, its orders service and a `README.md`. `my-app` is the folder and the name of your project. `--yes` accepts the defaults, including SQLite.

<!-- role: margin-note -->
The theme list adds `--preset` to the command. You can [change the theme](guide-change-the-theme.md) later, or set your own colour.

<!-- role: result -->
```text
✅ Project scaffolded successfully in 2.3s
  Created: 306 files, 51 directories
```

<!-- role: recovery -->
**Message:** `error: Could not find version of '@netscript/cli' that matches specified version constraint '{{version}}'`
**Cause:** Deno waits 24 hours before it installs a new release.
**Fix:** Add `--minimum-dependency-age=0` after `deno run`.

<!-- role: recovery -->
**Message:** `Error: The showcase requires Aspire and a database.`
**Cause:** Without `--yes` the command asks for a database and preselects `none`.
**Fix:** Add `--yes`, or select `sqlite`.

<!-- role: recovery -->
**Message:** `Error: Directory "/work/my-app" already exists. Use --force to overwrite.`
**Cause:** An earlier run created the folder.
**Fix:** Choose another name. `--force` overwrites your edits.

<!-- role: section -->
## Install the plugins and seed the orders

<!-- role: code -->
<!-- file: Terminal | focus: line 2 | point at: showcase:setup -->
```bash
cd my-app
deno task showcase:setup
```

<!-- role: body -->
Setup installs workers, sagas, triggers, streams, auth and AI. It copies the UI components into your project, creates a SQLite database and adds 40 orders.

<!-- role: margin-note -->
The first run downloads the packages. With empty caches on a busy machine, ours took 6 min 49 s.

<!-- role: result -->
```text
db seed completed successfully.
```

<!-- role: section -->
## Start the app

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: aspire:start -->
```bash
deno task aspire:start
```

<!-- role: result -->
```text
Dashboard:  https://localhost:39763
✅ AppHost started successfully.
```

<!-- role: body -->
Aspire runs ten processes and a Garnet container. Open the dashboard address and select `my-app-web`. Its link opens the app. Go to **Orders** for the seeded list.

<!-- role: margin-note -->
Aspire assigns a port to each process and the port changes between runs. Read the address in the dashboard.

<!-- role: recovery -->
**Message:** `aspire: command not found`
**Cause:** The Aspire CLI is missing from your `PATH`.
**Fix:** Run `dotnet tool install -g Aspire.Cli --version {{version.aspire}}`, open a new terminal and start the app again.

<!-- role: recovery -->
**Message:** `NETSCRIPT_AUTH_KV_OAUTH_KEY is required for the selected auth backend.`
**Cause:** The `auth` process needs an encryption key before anyone can sign in.
**Fix:** Continue without it. Orders, jobs and traces work, because their example operations are public.

<!-- role: recovery -->
**Message:** `Prisma Studio is not supported for the "file:./my-app.db" protocol.`
**Cause:** The optional database browser does not open this SQLite file.
**Fix:** Ignore the stopped `prisma-studio` resource.

<!-- role: section -->
## Fulfil an order

<!-- role: body -->
Open **SO-10481**. Press **Fulfil order**, wait two seconds and press **Refresh progress**.

<!-- role: figure -->
<!-- draw: the order page before and after, as two states of one plate. Before: "SO-10481", badge "Awaiting payment", "$358.00 USD", "Fulfilment: Not started", button "Fulfil order". After: badge "Shipped", "Fulfilment: completed", line "Shipped to customer for SO-10481", journey "Order accepted", "Payment confirmed", "Shipped to customer". -->
The order page before and after fulfilment.

<!-- role: caption -->
The web app responded after 5 ms. The worker changed the status after that, so the page needs a refresh.

<!-- role: recovery -->
**Symptom:** The order stays on `Awaiting payment`.
**Cause:** The job is in the queue and no worker is running.
**Fix:** Start `workers` in the Aspire dashboard. It takes the waiting job.

<!-- role: recovery -->
**Message:** `Order not found`
**Cause:** The seed data has orders 1 to 40.
**Fix:** Open an order from the list, or use `/orders/39` for SO-10481.

<!-- role: section -->
## Read the trace

<!-- role: body -->
In the dashboard, open **Traces** and choose `POST /orders/39/fulfil`. To get the same data as JSON, run:

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: workers -->
```bash
deno task aspire:otel -- traces workers --format json
```

<!-- role: table -->
| Time after the click | Process | Operation |
| --- | --- | --- |
| 0 ms | `my-app-web` | `POST /orders/39/fulfil` |
| 2 ms | `workers-api` | `triggerJob` puts the job in the queue |
| 26 ms | `workers` | `job.execute` starts `fulfil-order` |
| 80 ms | `sagas-api` | accepts `order.placed` |
| 131 ms | `sagas` | handles the order, then payment and shipping |
| 362 ms | `orders` | saves the status `shipped` |

<!-- role: caption -->
One trace ID covers 191 spans in seven processes and 386 ms.

<!-- role: section -->
## Install the netscript command

<!-- role: body -->
The guides use `netscript` as a command. Install it once:

<!-- role: code -->
<!-- file: Terminal | focus: line 2 | point at: --name netscript -->
```bash
deno install --global --allow-all --name netscript \
  jsr:@netscript/cli@{{version}}
netscript --version
```

<!-- role: result -->
```text
netscript {{version}}
```

<!-- role: section -->
## Stop the app

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: aspire stop -->
```bash
cd aspire && aspire stop
```

<!-- role: result -->
```text
✅ apphost.mts stopped successfully.
```

<!-- role: next -->
- [Define a contract operation](guide-define-contract.md): add an operation with its own error.
- [Run a background job](guide-run-a-job.md): send an email from a worker.
- [Background jobs and crash recovery](concept-what-survives-a-restart.md): check which data remains after a crash.
