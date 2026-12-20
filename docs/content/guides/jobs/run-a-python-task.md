---
type: guide
title: Run a Python task
status: shipped
task: Export member names and email addresses with Python
when: You have a Python script that you want to run from a NetScript project
replaces:
  - background-processing/how-to/run-a-polyglot-task.md
  - background-processing/how-to/run-a-polyglot-task.md#prerequisites
  - background-processing/how-to/run-a-polyglot-task.md#step-1-define-the-task
  - background-processing/how-to/run-a-polyglot-task.md#step-2-write-the-script
  - background-processing/how-to/run-a-polyglot-task.md#step-3-run-the-task-with-the-workers-cli
  - background-processing/how-to/run-a-polyglot-task.md#troubleshooting
  - background-processing/polyglot-tasks.md
  - background-processing/polyglot-tasks.md#minimal-example
  - background-processing/polyglot-tasks.md#input-and-output
  - background-processing/polyglot-tasks.md#production-notes
  - capabilities/polyglot-tasks.md
touches:
  - { path: workers/tasks/export-members.ts, ownership: yours }
  - { path: tasks/export_members.py, ownership: yours }
commands:
  - netscript generate plugins
symbols:
  - '@netscript/plugin-workers-core#defineTask'
  - '@netscript/plugin-workers-core#TaskDefinition'
---

<!-- role: title -->

# Run a Python task

<!-- role: lede -->

Run the member export from the project root. The workers CLI starts Python and reads the last line
of standard output as the result. You can test the export before you start a queue or a worker.

<!-- role: meta -->

Install the [workers plugin](/start/project-structure/) and Python. The command uses a POSIX shell.
Set `NETSCRIPT_PYTHON_PATH` if the interpreter is outside your `PATH`.

<!-- role: step -->

## Define the export task

<!-- role: code -->
<!-- file: workers/tasks/export-members.ts -->

```ts
import { defineTask, type TaskDefinition } from '@netscript/plugin-workers-core';

export const exportMembers: TaskDefinition<'export-members'> = defineTask('export-members')
  .runtime('python')
  .entrypoint('./tasks/export_members.py')
  .timeout(30_000)
  .retry(3)
  .build();
```

<!-- role: body -->

The workers CLI scans `workers/tasks/` at runtime and imports the TypeScript definition. The
executor resolves `./tasks/export_members.py` from the project root. If you set
`NETSCRIPT_TASKS_DIR`, the executor strips `./tasks/` and looks for `export_members.py` directly in
that directory.

<!-- role: margin-note -->

`netscript generate plugins` builds static registries for jobs and triggers. Changes to this task
take effect on the next CLI invocation.

<!-- role: step -->

## Write the Python script

<!-- role: code -->
<!-- file: tasks/export_members.py -->

```python
import json
import os

members = json.loads(os.environ["TASK_PAYLOAD"])["members"]
rows = [{"name": member["name"], "email": member["email"]} for member in members]
print(json.dumps({"count": len(rows), "rows": rows}))
```

<!-- role: body -->

The script expects a JSON string in `TASK_PAYLOAD`. Each member needs a name and an email address.
The export omits the member ID. Send diagnostics to standard error so the final line on standard
output contains only the JSON object.

<!-- role: step -->

## Run the export

<!-- role: body -->

Pass a JSON object to `--env`. The backslashes escape the quotes inside the value of `TASK_PAYLOAD`.

<!-- role: code -->
<!-- file: Terminal -->

```bash
NETSCRIPT_TASKS_DIR="$PWD/tasks" deno run -A @netscript/plugin-workers/cli \
  run-task export-members \
  --env='{"TASK_PAYLOAD":"{\"members\":[{\"id\":\"1\",\"name\":\"Ada\",\"email\":\"ada@acme.example\"}]}"}'
```

<!-- role: section -->

## Check the exported rows

<!-- role: body -->

The CLI prints the script output first. In the report that follows, check that `result.taskId` is
`export-members` and `result.result.count` is 1. The row contains Ada’s name and email address.

<!-- role: recovery -->

**Symptom:** The CLI reports success but `result.result` is `null`. **Cause:** The last line
contains a log message or a JSON array. **Fix:** Print the object with `count` and `rows` last.

<!-- role: recovery -->

**Message:** `Worker task export-members was not found.` **Cause:** The CLI cannot find the task
definition. **Fix:** Run the command beside `netscript.config.ts` and check the filename
`workers/tasks/export-members.ts`.

<!-- role: section -->

## Limits of a local run

<!-- role: body -->

The definition sets a timeout of 30 seconds and a retry limit of 3. The CLI calls the executor once.
A failed local run needs another invocation.

<!-- role: body -->

The command exposes the input in the process arguments and prints the rows to the terminal. For
private data, pass an export ID and load the members inside the script.

<!-- role: next -->

- [Isolate tasks from the worker process](/concepts/process-isolation/)
- [Run a background job](/guides/jobs/run-a-job/)
