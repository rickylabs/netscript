---
type: concept
title: Isolate tasks from the worker process
status: shipped
task: Decide which data and permissions a task can share with its worker
when: A script can crash, consume memory or keep the worker busy
replaces:
  - background-processing/how-to/add-a-task-runtime-adapter.md#production-notes
  - background-processing/how-to/add-a-task-runtime-adapter.md#next-steps
  - background-processing/how-to/restrict-worker-task-permissions.md
  - background-processing/how-to/restrict-worker-task-permissions.md#prerequisites
  - background-processing/how-to/restrict-worker-task-permissions.md#step-1-start-from-a-restrictive-preset
  - background-processing/how-to/restrict-worker-task-permissions.md#step-2-check-the-emitted-flags
  - background-processing/how-to/restrict-worker-task-permissions.md#troubleshooting
  - background-processing/how-to/restrict-worker-task-permissions.md#production-notes
  - background-processing/how-to/run-a-polyglot-task.md#step-4-sandbox-a-deno-task
  - background-processing/how-to/run-a-polyglot-task.md#production-notes
  - background-processing/how-to/run-a-polyglot-task.md#next-steps
  - background-processing/polyglot-tasks.md#how-a-task-runs
symbols:
  - '@netscript/plugin-workers-core/executor#createDefaultTaskExecutor'
  - '@netscript/plugin-workers-core/executor#TaskExecutionOptions'
---

<!-- role: title -->

# Isolate tasks from the worker process

<!-- role: lede -->

A task runs in a child process with its own memory. If Python exits with an error, the worker can
inspect the exit code and handle the failure. The child inherits the worker’s environment and
operating system permissions.

<!-- role: section -->

## Follow a task across the process boundary

<!-- role: figure -->

```mermaid
flowchart TB
  worker["Worker process<br/>Task executor"] -->|JSON on stdin| child["Python or .NET<br/>Separate memory, inherited environment"]
  worker -.->|timeout| stop["Terminate the process tree"]
  child -->|JSON on stdout| result["Worker reads the result"]
  child -->|nonzero exit| failure["Worker records a failed attempt"]
```

<!-- role: caption -->

The executor can write JSON to standard input. The member export reads its input from an environment
variable instead.

<!-- role: section -->

## Consequences for the worker

<!-- role: body -->

A TypeScript job shares the worker’s event loop. A CPU-bound loop in a job delays other work on that
loop. A task pays the cost of starting another runtime, but the worker can process other events
while the child runs.

<!-- role: body -->

The child cannot change an object in the worker’s heap. The processes still compete for CPU and
memory. An operating system that runs out of memory can terminate the worker. Set a memory limit on
the container that runs the workload.

<!-- role: section -->

## Pass input and read the result

<!-- role: body -->

The executor accepts bytes or JSON in `stdin`. The executor writes the input once and closes the
pipe. Without input, the child receives a closed stream. The Python export uses `TASK_PAYLOAD`, so
switching to standard input also requires changing the script to read `sys.stdin`.

<!-- role: table -->

| Channel         | Behaviour                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Standard input  | The executor rejects more than 1 MiB before starting the child.                                            |
| Standard output | The executor parses the last nonempty line as a JSON object. An array or invalid JSON gives a null result. |
| Standard error  | Diagnostics appear in `stderr` independently of the result.                                                |
| Environment     | Task variables override inherited values. Variables passed to the execution override both.                 |

<!-- role: body -->

The executor retains the last 1 MiB of each output stream by default. A long final line can lose the
beginning of its JSON object. Write a large export to storage and return its location. Set
`stdoutLimitBytes` or `stderrLimitBytes` to fail a task when the total output exceeds the chosen
limit.

<!-- role: section -->

## Handle a crash or timeout

<!-- role: body -->

The default executor timeout is 300 seconds. A task can override the default with `.timeout()` in
milliseconds. The Python export sets 30 seconds. An execution option takes precedence over the task
definition.

<!-- role: body -->

On timeout the executor requests termination of the process tree and reports `timeout`. A nonzero
exit produces a failed result. Check `success`, `exitCode` and `stderr` before using the parsed
result. A child can print valid JSON and then crash.

<!-- role: body -->

Run the [Python export](/guides/jobs/run-a-python-task/) with a missing `members` field, then with
an empty list. The first Python process exits on a missing key. The same executor starts the next
process.

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno eval '
import { createDefaultTaskExecutor } from "@netscript/plugin-workers-core/executor";
import { exportMembers } from "./workers/tasks/export-members.ts";
const executor = createDefaultTaskExecutor();
for (const payload of [{}, { members: [] }]) {
  const run = await executor.execute(exportMembers, {
    env: { TASK_PAYLOAD: JSON.stringify(payload) }
  });
  console.log(run.status, run.exitCode);
}'
```

<!-- role: result -->

```text
failed 1
completed 0
```

<!-- role: body -->

Termination cannot undo a database commit. If an export writes a file before the child exits, a
retry may find that file. Use a stable export ID and publish the file only after the write
completes.

<!-- role: section -->

## Limit access to files and credentials

<!-- role: body -->

The Deno adapter uses `--allow-all` when the task omits permissions. Supply an explicit permissions
object to restrict a Deno task. For example, a read list containing only `./templates` produces
`--allow-read=./templates`. Check that the script can read a template and fails to read an unrelated
file.

<!-- role: body -->

Deno permission flags apply only to Deno tasks. Run Python and .NET with an operating system account
that can access only the required files. Keep unrelated credentials out of the worker environment.
Use a separate worker if the script requires different access.

<!-- role: next -->

- [Run a Python task](/guides/jobs/run-a-python-task/)
- [Background jobs and crash recovery](/concepts/durability/)
