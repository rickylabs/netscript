---
type: command
title: netscript service add
status: shipped
task: Look up the options, files, defaults and errors of the command
when: You add a service to a project
commands:
  - netscript service add
  - netscript service set
  - netscript service remove
---

<!-- role: title -->
# netscript service add

<!-- role: lede -->
Creates a service: a Deno process with its own contract, router and health endpoint. The command also registers the service in Aspire and in the Deno workspace. Run it inside a NetScript project.

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: --name members -->
```bash
netscript service add --name members
```

<!-- role: result -->
```text
Added service "members" on port 54279.
Created 2 contract files.
Created 12 service files.
Regenerated 2 Aspire helper files.
Next steps:
  Run the service on its own server: deno task --cwd services/members dev
  Or put it into the web app: set NETSCRIPT_UNIFIED_SERVICES=members when you run the build task of the app.
```

<!-- role: margin-note -->
Under Aspire the service listens on a port that Aspire picks at each start. The printed port applies when you run `main.ts` alone.

<!-- role: section -->
## Options

<!-- role: table -->
| Option | Default | Effect |
| --- | --- | --- |
| `--name <name>` | Required | Names the service, its folder and its contract. Lowercase letters, digits and hyphens, with a letter first. |
| `--port <port>` | Aspire picks a free port | Fixes the port with `HostPort` in `appsettings.json`. |
| `--refs <refs>` | None | Lists the services this one calls, separated by commas. Aspire passes their addresses in variables such as `services__members__http__0`. |
| `--with-client` | Off | Writes a typed client and cached queries into the web app for each service in the project. |
| `--force` | Off | Overwrites existing files. The command still refuses a registered service. |
| `--project-root <path>` | The project around the current directory | Runs against another project. |

<!-- role: margin-note -->
The command does not check the names in `--refs`. A typing error shows up later as `Service URL not found for "nowhere" (http)`.

<!-- role: section -->
## Files

<!-- role: tree -->
- `my-app`
  - `contracts/versions/v1`
    - `members.contract.ts`: Yours
    - `mod.ts`: Entry added
  - `services/members`
    - `src`
      - `main.ts`: Yours
      - `router.ts`: Yours
      - `routers/v1.ts`: Yours
      - `routers/health.ts`: Yours
      - `application/`: Yours
      - `domain/`: Yours
      - `adapters/`: Yours
    - `deno.json`: Yours
  - `aspire/.helpers`
    - `register-services.mts`: Generated
    - `config-schema.mts`: Generated
  - `apps/<app>/lib`
    - `members.ts` with `--with-client`: Generated
  - `deno.json`: Entry added
  - `appsettings.json`: Entry added

Files that `netscript service add --name members` creates or changes.

<!-- role: caption -->
Edit the files marked "Yours". NetScript rewrites the generated ones the next time you add a service or run `netscript generate aspire`.

<!-- role: section -->
## Defaults of the new service

<!-- role: table -->
| Property | Value | Change it in |
| --- | --- | --- |
| Operations | `session`, `health.check`, `list`, `updateStatus` | `members.contract.ts` |
| Storage without a database | Sample records in process memory, reset on restart | `src/adapters/` |
| Authentication | Public, with the reason written in the code | `auth` in `src/main.ts` |
| Largest request body | 1 MiB | `bodyLimit.maxBytes` in `src/main.ts` |
| Graceful shutdown | 30 seconds in total, with up to 5 reserved for cleanup | `drainTimeoutMs` in `serve()` |
| Deno permissions | `--allow-net --allow-env --allow-read --allow-sys` | `Permissions` in `appsettings.json` |

<!-- role: callout -->
**A new service is public.** Install the auth plugin before you expose it, then set `access` on each operation.

<!-- role: margin-note -->
The permissions leave out file writes and subprocesses. Add `--allow-write=<path>` for a handler that saves a file, then run `netscript generate aspire`.

<!-- role: section -->
## Second run

<!-- role: body -->
For a registered service the command changes nothing and exits with an error, with or without `--force`.

<!-- role: result -->
```text
Error: A service named "members" already exists in the workspace
  name: members
  type: service
  existingMember: ./services/members
```

<!-- role: body -->
If the registration is gone and the files remain, the command registers the service again and keeps your files. `--force` replaces them in that case, including your handlers.

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: set -->
```bash
netscript service set members --port 4200
```

<!-- role: result -->
```text
Updated service 'members' and regenerated 1 Aspire helper files.
```

<!-- role: caption -->
Use `service set` to change the port of a registered service. Restart Aspire to apply it.

<!-- role: section -->
## Errors

<!-- role: recovery -->
**Message:** `Error: Missing required option: --name`
**Cause:** The command does not prompt for a name.
**Fix:** Add `--name members`.

<!-- role: recovery -->
**Message:** `Error: Invalid service name "Team Service". Names must match /^[a-z][a-z0-9-]*$/ (kebab-case, starting with a letter).`
**Cause:** The name becomes a folder, a resource and part of an environment variable.
**Fix:** Use `team-service`.

<!-- role: recovery -->
**Message:** `Error: Could not find a NetScript project root from the current directory.`
**Cause:** You ran the command outside a project.
**Fix:** Change to the project folder or pass `--project-root`.

<!-- role: section -->
## Operation and cost

<!-- role: body -->
Each service adds one Deno process. It serves `/health`, `/health/live` and `/health/ready`, and Aspire polls `/health` before it reports the service as healthy. Requests arrive at `/api/rpc` from NetScript clients and at `/api` as REST. The process exports traces under the service's name.

<!-- role: section -->
## Alternatives

<!-- role: table -->
| Requirement | Use |
| --- | --- |
| One more operation on an existing service | `netscript service add-handler members invite` |
| A typed API without another process | [The in-process transport](/reference/sdk/client/) |
| Work that continues after the response | [A background job](/guides/jobs/run-a-job/) |
| A call from one existing service to another | `netscript service ref add billing members` |
| Removing a service | `netscript service remove members`, which deletes its folder and contract |

<!-- role: next -->
- [Define a contract operation](/guides/apis/define-a-contract/)
- [Service client reference](/reference/sdk/client/)
