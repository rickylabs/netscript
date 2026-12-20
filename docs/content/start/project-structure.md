---
type: start
title: Locate apps, services and workers
status: shipped
task: Find the source files for an invitation and the registries that load them
when: You open a project for the first time or need to change a generated file
replaces:
  - explanation/architecture.md
  - explanation/architecture.md#the-published-surface
  - explanation/architecture.md#four-layers-one-direction-of-dependency
  - explanation/architecture.md#configuration-layers
  - explanation/architecture.md#naming-conventions
  - explanation/index.vto
commands:
  - netscript init
  - netscript plugin install
  - netscript generate plugins
---

<!-- role: title -->

# Locate apps, services and workers

<!-- role: lede -->

Start with the part of the invitation you want to change. The web app displays the form. The members
service checks who may invite someone. A worker sends the email. The contract describes what the
form can send to the service.

<!-- role: section -->

## Find the project files

<!-- role: body -->

This tree shows selected paths in a project called `my-app`. Create the members service with the
project.

<!-- role: code -->
<!-- file: Terminal -->

```bash
netscript init my-app --db sqlite --service true --service-name members --yes --path . --no-git
```

<!-- role: body -->

Enter `my-app` and install the plugins used in the [background processing guides](/guides/jobs/).

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd my-app
netscript plugin install stream --name streams
netscript plugin install worker --name workers
netscript plugin install trigger --name triggers
netscript generate plugins
cd ..
```

<!-- role: tree -->

- `apps/`
  - `my-app-web/` Fresh pages and routes
- `contracts/`
  - `versions/` Operation inputs and results
- `services/`
  - `members/` Service handlers
- `database/`
  - `sqlite/schema/schema.prisma` Tables and constraints
- `workers/`
  - `jobs/` Queued handlers
  - `tasks/` Task definitions
- `triggers/` Webhooks and schedules
- `streams/` Stream plugin
- `aspire/`
  - `apphost.mts` Process startup
- `netscript.config.ts` Project configuration
- `appsettings.json` Aspire resource settings
- `.netscript/generated/` Plugin registries: Generated

<!-- role: section -->

## Choose the file to edit

<!-- role: body -->

To add a field to an invitation, change the operation in `contracts/versions/` first. Both the
service and the web client use that contract. Validate the caller’s permissions in the service. Put
a constraint that must hold across requests in the database schema.

<!-- role: body -->

To change how the email is sent, edit the handler in `workers/jobs/`. To change when a job starts,
edit the schedule in `triggers/`. Run `netscript generate plugins` after adding or renaming a job or
trigger. Generation overwrites the registry files.

<!-- role: section -->

## Check the generated registries

<!-- role: body -->

From the directory above `my-app`, list the generated files.

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd my-app
ls .netscript/generated/plugin-workers/job-registry.ts \
  .netscript/generated/plugin-triggers/triggers.registry.ts
```

<!-- role: result -->

```text
.netscript/generated/plugin-triggers/triggers.registry.ts
.netscript/generated/plugin-workers/job-registry.ts
```

<!-- role: recovery -->

**Symptom:** The job registry is missing. **Cause:** The workers plugin is missing or generation ran
in another project. **Fix:** Look for `workers/plugin.ts` in the project. Install the worker plugin
if needed, then run `netscript generate plugins` beside `netscript.config.ts`.

<!-- role: next -->

- [Define a contract operation](/guides/apis/define-a-contract/)
- [Move work to a background job](/guides/jobs/)
