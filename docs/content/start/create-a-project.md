---
type: start
title: Create a project
status: shipped
task: Create a Fresh web app and add a members service
when: You want to start with your own pages and API
commands:
  - netscript init
  - netscript service add
---

<!-- role: title -->

# Create a project

<!-- role: lede -->

Start a Fresh web app with Deno. Add a members service, then use Aspire to run both processes and
check the service.

<!-- role: meta -->

Install Deno {{version.deno}}. To run the service with Aspire, install the Aspire CLI
{{version.aspire}} and Docker.

<!-- role: step -->

## Create the workspace

<!-- role: code -->
<!-- file: Terminal | choices: theme -->

```bash
deno run -A jsr:@netscript/cli@{{version}} init my-app
```

<!-- role: body -->

Accept the defaults at each prompt, or add `--yes` to skip the prompts. The CLI creates `my-app`
with a web app, a Garnet cache configuration and no database or example service. Look for these
lines in the output.

<!-- role: result -->

```text
✓ Frontend app "my-app-web" (Fresh framework)
✓ Contracts (v1 stub)
✓ Plugins (empty registry)
```

<!-- role: recovery -->

**Message:**
`error: Could not find version of '@netscript/cli' that matches specified version constraint '{{version}}'`
**Cause:** Deno waits 24 hours before installing a new release. **Fix:** Retry when the release is
24 hours old. To install a release you trust sooner, add `--minimum-dependency-age=0` after
`deno run` for this command.

<!-- role: recovery -->

**Message:** `Error: Directory "/work/my-app" already exists. Use --force to overwrite.` **Cause:**
The target directory already exists. **Fix:** Choose another project name to keep the files in
`my-app`.

<!-- role: table -->

| Option               | Effect                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--preset cupertino` | Apply the Cupertino theme. The theme list above sets this option.                                                                                                                                |
| `--db sqlite`        | Add a SQLite database. Other choices are `postgres`, `mysql`, `mssql`, `turso` and `none`.                                                                                                       |
| `--from shop`        | Create the [shop](/starters/shop/) app. Substitute [assistant](/starters/assistant/) or [analytics](/starters/analytics/) for `shop` to run another starter. Follow the setup steps on its page. |

<!-- role: step -->

## Run the web app

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd my-app
deno task dev
```

<!-- role: body -->

Open the local address that Vite prints. The Overview page comes from
`apps/my-app-web/routes/index.tsx`. Press Ctrl+C to stop the web app before you start it again under
Aspire.

<!-- role: step -->

## Add the members service

<!-- role: body -->

Install the `netscript` command once. Run `service add` from the project root.

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno install --global --allow-all --name netscript jsr:@netscript/cli@{{version}}
netscript service add --name members
```

<!-- role: result -->

```text
Created 2 contract files.
Created 12 service files.
Regenerated 2 Aspire helper files.
```

<!-- role: body -->

Open `contracts/versions/v1/members.contract.ts` to see the operations. The handlers live in
`services/members/src/routers/`. The service keeps sample records in memory until it restarts.

<!-- role: step -->

## Start the app and service with Aspire

<!-- role: body -->

Restore the AppHost SDK once from the `aspire` directory. Start the workspace from the project root.

<!-- role: code -->
<!-- file: Terminal -->

```bash
(cd aspire && aspire restore)
deno task aspire:start
```

<!-- role: recovery -->

**Message:** `aspire: command not found` **Cause:** The shell cannot find the Aspire CLI on `PATH`.
**Fix:** Run `curl -sSL https://aspire.dev/install.sh | bash -s -- --version {{version.aspire}}`. On Windows,
follow the [install steps of Aspire](https://aspire.dev/get-started/install-cli/). Open a new
terminal in `my-app` and repeat the commands above.

<!-- role: body -->

Open the dashboard address that Aspire prints. Follow the link for `my-app-web` to return to
Overview. Open the `members` endpoint and append `/health` to its address. The service returns HTTP
200 when healthy.

<!-- role: margin-note -->

Aspire assigns ports at startup. Use the address for `members` in the dashboard. The port printed by
`service add` applies when you start the service on its own.

<!-- role: step -->

## Stop the workspace

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd aspire && aspire stop
```

<!-- role: next -->

- [Change the theme](/guides/ui/change-the-theme/)
- [Define a contract operation](/guides/apis/define-a-contract/)
- [netscript service add](/reference/cli/service-add/)
