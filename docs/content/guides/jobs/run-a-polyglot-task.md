---
type: guide
title: Run a polyglot task
status: shipped
task: Run Python in a worker and read its JSON result
when: A job needs a script or compiled program in another runtime
touches:
  - { path: score.ts, ownership: yours }
  - { path: scripts/score.py, ownership: yours }
symbols:
  - '@netscript/plugin-workers-core/builders#defineTask'
  - '@netscript/plugin-workers-core/executor#createDefaultTaskExecutor'
  - '@netscript/plugin-workers-core/executor#TaskRuntimeAdapter'
---

<!-- role: title -->

# Run a polyglot task

<!-- role: lede -->

Run a Python script from a Deno worker. Return the number of passing scores to the caller, then
follow the subprocess in an Aspire trace.

<!-- role: meta -->

<!-- system-path: Polyglot task -->

[Open path in Explorer](/explore/?view=system&scenario=polyglot-task&scale=path&path=polyglot-task&node=plugin-workers-core)

<!-- role: step -->

## Choose a runtime

<!-- role: body -->

Install Python on the worker host. The Python adapter runs `python3 -u` on Unix and `py -u` on
Windows. Pick the adapter that matches the entrypoint. The default is `deno`.

<!-- role: code -->

<!-- runtime: Python -->

<!-- file: Deno -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('deno')
  .entrypoint('./scripts/score.ts')
  .permissions({})
  .timeout(30_000)
  .build();
```

<!-- file: Python -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('python')
  .entrypoint('./scripts/score.py')
  .timeout(30_000)
  .build();
```

<!-- file: .NET -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('dotnet')
  .entrypoint('./scripts/Score.cs')
  .timeout(30_000)
  .build();
```

<!-- file: Shell -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('shell')
  .entrypoint('./scripts/score.sh')
  .timeout(30_000)
  .build();
```

<!-- file: PowerShell -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('powershell')
  .entrypoint('./scripts/score.ps1')
  .timeout(30_000)
  .build();
```

<!-- file: cmd -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('cmd')
  .entrypoint('./scripts/score.cmd')
  .timeout(30_000)
  .build();
```

<!-- file: Executable -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';

const score = defineTask('score')
  .runtime('executable')
  .entrypoint('./scripts/score')
  .timeout(30_000)
  .build();
```

<!-- role: body -->

Use `shell` for Bash, `powershell` for PowerShell and `cmd` for Windows batch files. The .NET
adapter runs a `.cs` file with `dotnet run`. Use `executable` for a Go, Rust or C++ binary built for
the worker host.

<!-- role: step -->

## Return a result

<!-- role: body -->

Create `scripts/score.py`. Read the scores from standard input and the threshold from the first
argument. Send diagnostics to standard error.

<!-- role: code -->

<!-- file: scripts/score.py -->

```python
import json, os, sys

scores = json.load(sys.stdin)
threshold = int(sys.argv[1])
print(os.environ["BATCH"], file=sys.stderr)
print(json.dumps({"kept": sum(n >= threshold for n in scores)}))
```

<!-- role: step -->

## Execute the task

<!-- role: body -->

Save the complete Python example as `score.ts`. Run the file from the directory containing
`scripts/`.

<!-- role: code -->

<!-- file: score.ts -->

```ts
import { defineTask } from '@netscript/plugin-workers-core/builders';
import { createDefaultTaskExecutor } from '@netscript/plugin-workers-core/executor';

const score = defineTask('score')
  .runtime('python')
  .entrypoint('./scripts/score.py')
  .timeout(30_000)
  .build();

const run = await createDefaultTaskExecutor().execute(score, {
  args: ['80'],
  env: { BATCH: 'morning' },
  stdin: [74, 80, 92],
});
if (!run.success) throw new Error(run.error ?? run.stderr);
console.log(run.result);
```

<!-- role: body -->

The adapter writes up to 1 MiB of bytes or JSON to stdin and closes it. Bound argv and environment
values in your application. Call options override matching task environment keys, which override the
worker environment.

<!-- role: step -->

## Check the output

<!-- role: code -->

```bash
deno run --allow-env --allow-read --allow-run=python3 score.ts
```

<!-- role: body -->

On Unix, check that `kept` is 2. On Windows grant `--allow-run=py`. A direct call runs once. For
queue delivery and retries, call the executor from a [background job](/guides/jobs/run-a-job/) and
fail the job when execution fails.

<!-- role: callout -->

<!-- tone: info -->

**A successful task can return null.** The executor parses the last stdout line as a JSON object. An
array, a trailing log message or a multiline object leaves `run.result` null.

<!-- role: step -->

## Limit process access

<!-- role: callout -->

**Deno permissions apply only to Deno tasks.** Omitting `.permissions()` passes `--allow-all`. Use
`.permissions({})` to grant no flags or name the files and hosts the script needs. For every other
runtime, configure the OS account or container sandbox yourself. Remove unrelated secrets from the
worker environment.

<!-- role: step -->

## Register a custom adapter

<!-- role: body -->

Implement `TaskRuntimeAdapter` with `id`, `runtime`, `supports` and `execute`. The executor checks
`customAdapters` by task type first. This factory replaces the Python adapter and keeps the other
six defaults.

<!-- role: code -->

<!-- file: executor.ts -->

```ts
import {
  MultiRuntimeTaskExecutor,
  type TaskRuntimeAdapter,
} from '@netscript/plugin-workers-core/executor';

export function executorFor(adapter: TaskRuntimeAdapter) {
  return new MultiRuntimeTaskExecutor({
    customAdapters: { python: adapter },
  });
}
```

<!-- role: step -->

## Verify the trace

<!-- role: body -->

Set `WORKERS_CONCURRENCY` to a positive integer. Start with one slot per worker and watch queue age,
CPU and peak memory before raising the limit.

The queued task path passes `TRACEPARENT` and `TRACESTATE` from the active span or the message.
Direct calls take `traceparent` and `tracestate` as options. Extract that context in the child
before starting a span. Export it to the same collector and check that Aspire shows the worker and
child under one trace ID.

<!-- role: next -->

- [Build a durable AI chat](/guides/ai/build-a-durable-chat/)
