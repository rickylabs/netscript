---
type: start
title: Run the shop starter
status: shipped
task: Create a finished shop, fulfil one order and follow it through six processes
when: You want to see a complete NetScript app before you write one
commands:
  - netscript init
---

<!-- role: title -->
# Run the shop starter

<!-- role: lede -->
The shop starter is a finished app with a storefront, an admin area and background jobs. Create it, fulfil one order, then follow that order through six processes in the Aspire trace.

<!-- role: meta -->
Install Deno {{version.deno}}, the Aspire CLI and the .NET SDK. The starter uses SQLite. PostgreSQL requires Docker.

<!-- role: margin-note -->
Aspire starts Garnet, the local queue and cache, in a container. Without Docker it runs the .NET tool instead.

<!-- role: step -->
## Create the project

<!-- role: code -->
<!-- file: Terminal | choices: theme -->
```bash
deno run -A jsr:@netscript/cli@{{version}} init my-app --from shop --yes
```

<!-- role: body -->
The starter ships inside the CLI. The command writes the web app, its `shop` service and a `README.md`. `my-app` is the folder and the name of your project. `--yes` accepts the defaults, including SQLite.

<!-- role: margin-note -->
The theme list adds `--preset` to the command. You can [change the theme](/guides/ui/change-the-theme/) later, or set your own colour.

<!-- role: result -->
```text
✅ Project scaffolded successfully in 4.7s
  Created: 427 files, 51 directories
```

<!-- role: recovery -->
**Message:** `error: Could not find version of '@netscript/cli' that matches specified version constraint '{{version}}'`
**Cause:** Deno waits 24 hours before it installs a new release.
**Fix:** Add `--minimum-dependency-age=0` after `deno run`.

<!-- role: recovery -->
**Message:** `Error: The starter "shop" supports --db sqlite or --db postgres.`
**Cause:** The command has another value for `--db`.
**Fix:** Leave out `--db` to use SQLite, or write `--db postgres`.

<!-- role: recovery -->
**Message:** `Error: Directory "/work/my-app" already exists. Use --force to overwrite.`
**Cause:** An earlier run created the folder.
**Fix:** Choose another name. `--force` overwrites your edits.

<!-- role: step -->
## Install the plugins and seed the orders

<!-- role: code -->
<!-- file: Terminal -->
```bash
cd my-app
deno task setup
```

<!-- role: body -->
Setup installs workers, sagas, triggers, streams and AI. It creates a SQLite database and adds 8 products, 14 customers and 482 orders.

<!-- role: margin-note -->
With the packages already downloaded, ours took 3 min 8 s. The first run takes longer.

<!-- role: result -->
```text
db seed completed successfully.
```

<!-- role: step -->
## Start the app

<!-- role: code -->
<!-- file: Terminal -->
```bash
deno task aspire:start
```

<!-- role: result -->
```text
Dashboard:  https://localhost:41883
✅ AppHost started successfully.
```

<!-- role: body -->
Aspire runs nine processes and Garnet. Open the dashboard address and select `my-app-web`. Its link opens the storefront.

<!-- role: margin-note -->
Aspire assigns a port to each process and the port changes between runs. Read the address in the dashboard.

<!-- role: recovery -->
**Message:** `aspire: command not found`
**Cause:** The Aspire CLI is missing from your `PATH`.
**Fix:** Run `dotnet tool install -g Aspire.Cli --version {{version.aspire}}`, open a new terminal and start the app again.

<!-- role: recovery -->
**Message:** `Prisma Studio is not supported for the "file:./my_app.db" protocol.`
**Cause:** The optional database browser does not open this SQLite file.
**Fix:** Ignore the stopped `prisma-studio` resource.

<!-- role: step -->
## Fulfil an order

<!-- role: body -->
Open `/admin` in the web app. Enter `owner@example.com`, press **Send code** and open the local inbox for the six digits. Then open **Orders** and choose **SO-10477**. Press **Fulfil order**, wait two seconds and press **Refresh**.

<!-- role: figure -->
<!-- drawing: order -->
The web app responded after 35 ms. The worker changed the status after that, so the page needs a refresh.

<!-- role: recovery -->
**Symptom:** The order stays on `Awaiting payment`.
**Cause:** The job is in the queue and no worker is running.
**Fix:** Start `workers` in the Aspire dashboard. It takes the waiting job.

<!-- role: step -->
## Read the trace

<!-- role: body -->
In the dashboard, open **Traces** and choose `POST /admin/orders/477/fulfil`. To get the same data as JSON, run:

<!-- role: code -->
<!-- file: Terminal -->
```bash
deno task aspire:otel -- traces workers --format json
```

<!-- role: table -->
| Time after the click | Process | Operation |
| --- | --- | --- |
| 0 ms | `my-app-web` | `POST /admin/orders/477/fulfil` |
| 31 ms | `workers-api` | `triggerJob` puts the job in the queue |
| 72 ms | `workers` | `job.execute` starts `fulfil-order` |
| 101 ms | `sagas-api` | `publish` accepts the order event |
| 147 ms | `sagas` | handles the order, then payment and shipping |
| 349 ms | `shop` | saves the status `shipped` |

<!-- role: caption -->
One trace ID covers 259 spans across the six processes above in 394 ms.

<!-- role: step -->
## Install the netscript command

<!-- role: body -->
The guides use `netscript` as a command. Install it once:

<!-- role: code -->
<!-- file: Terminal -->
```bash
deno install --global --allow-all --name netscript \
  jsr:@netscript/cli@{{version}}
netscript --version
```

<!-- role: result -->
```text
netscript {{version}}
```

<!-- role: step -->
## Stop the app

<!-- role: code -->
<!-- file: Terminal -->
```bash
cd aspire && aspire stop
```

<!-- role: result -->
```text
✅ apphost.mts stopped successfully.
```

<!-- role: next -->
- [Define a contract operation](/guides/apis/define-a-contract/)
- [Run a background job](/guides/jobs/run-a-job/)
- [Background jobs and crash recovery](/concepts/durability/)
