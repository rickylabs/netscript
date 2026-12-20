---
type: start
title: Run the assistant starter
status: shipped
task: Ask the local model to save a note and approve the change
when: You want to see how a worker streams an answer and a user approves a tool call
commands:
  - netscript init
---

<!-- role: title -->

# Run the assistant starter

<!-- role: lede -->

Ask the assistant to save a note. Check the proposed text in the chat, then approve the change and
open the saved note. The local test model runs without an API key.

<!-- role: meta -->

Use Linux or macOS with Deno {{version.deno}}, the Aspire CLI {{version.aspire}} and the .NET SDK.

<!-- role: step -->

## Create the assistant project

<!-- role: code -->
<!-- file: Terminal | choices: theme -->

```bash
deno run -A jsr:@netscript/cli@{{version}} init my-app --from assistant --yes
```

<!-- role: result -->

```text
Next steps:
  1. cd my-app
  2. deno task setup
  3. deno task aspire:start
```

<!-- role: body -->

`--yes` accepts the default database, `--db sqlite`. To run PostgreSQL in Docker, add
`--db postgres` to the command.

<!-- role: recovery -->

**Message:** `Error: The starter "assistant" needs Aspire. Remove --no-aspire.` **Cause:** The
assistant uses separate processes for chats and background jobs. **Fix:** Run the command above
without `--no-aspire`.

<!-- role: step -->

## Set up the database and workers

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd my-app
deno task setup
```

<!-- role: result -->

```text
Assistant sample data ready: 2 accounts, 15 threads, 11 notes, 4 tasks, 4 actions and 180 days of usage.
```

<!-- role: body -->

Setup installs streams, workers and triggers. The setup script saves the key for private answer
streams in `$HOME/.secrets` outside the project.

<!-- role: recovery -->

**Message:** `Private assistant streams require POSIX secret-file permissions` **Cause:** Setup
cannot set the required file permissions on Windows. **Fix:** Run setup and start the app on Linux
or macOS.

<!-- role: step -->

## Sign in to the web app

<!-- role: body -->

For this example, leave model provider credentials unset so the assistant uses `local:test`.

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno task aspire:start
```

<!-- role: body -->

In the Aspire dashboard, check that `assistant`, `streams`, `workers-api`, `workers`, `triggers-api`
and `triggers` are running. Open `my-app-web`. At `/sign-in`, enter `owner@example.com` and select
**Send code**. Select **Open the inbox** to read the six digits at `/inbox`. Return to the form,
enter the code and select **Sign in**.

<!-- role: margin-note -->

The local inbox closes if other computers can reach the development server. Leave
`NETSCRIPT_VITE_HOST` unset to use the loopback address.

<!-- role: step -->

## Approve a note in a new chat

<!-- role: body -->

Open `/chat` (or select **New chat**). Send `Save a note about the release checklist`. The
`assistant` service saves the message and queues an answer through `workers-api`. The `workers`
process runs `workers/jobs/answer.ts`. The web app reads the private answer from `streams`. The chat
at `/chat/[thread]` receives updates over server-sent events from
`/chat/[thread]/turns/[turn]/stream`.

<!-- role: result -->

```text
I have prepared the change. It takes effect when you approve it.
```

<!-- role: body -->

Read **Proposed text**. Select **Approve** in the chat, then **Open the note**. Check that the title
is `the release checklist` and the body contains your message. Open `/notes` and reload the page to
check that the note persists.

<!-- role: body -->

You can also review pending changes at `/approvals`. **Decline** leaves the note unchanged.
Proposals expire after seven days.

<!-- role: table -->

| Tools in `ai/tools.ts`                                    | Approval rule                                         |
| --------------------------------------------------------- | ----------------------------------------------------- |
| `search_notes`, `read_note`, `list_tasks`, `current_time` | Read only. The worker runs these without approval.    |
| `save_note`, `delete_note`, `plan_task`                   | The service applies the proposal when you approve it. |

<!-- role: body -->

Open `/tasks` to see scheduled messages. Each minute, `triggers` queues a job to start due tasks.
Sign out and sign in as `sam@example.com` to check that `/chats` and `/notes` show Sam's own data.

<!-- role: step -->

## Connect a model provider

<!-- role: body -->

Set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENROUTER_API_KEY` for both `assistant` and
`workers`. For an OpenAI-compatible server, set `OPENAI_BASE_URL` too. Restart the app. A new chat
uses the first available model in `ai/models.ts`. When several models are available, choose one
beside the message field.

<!-- role: body -->

Open `/usage` to compare token counts by model and day.

<!-- role: recovery -->

**Message:** `The model did not answer.` **Cause:** The worker could not get an answer from the
provider. **Fix:** Check the provider key in the worker environment and the model name in
`ai/models.ts`. Restart the worker and select **Try again** in the chat.

<!-- role: step -->

## Stop the assistant

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd aspire && aspire stop
```

<!-- role: next -->

- [Change the theme](/guides/ui/change-the-theme/)
- [Run a background job](/guides/jobs/run-a-job/)
