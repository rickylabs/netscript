# Prisma query ownership

RFC 0023 G, #2941 and #2942. Reviewed main at e39d5eb60. The stack starts at
#2970 (5d1a97fca) to inherit its failure handling. The only additional main commit
is the accepted design. #2965 establishes why an independent batch root loses sampling.

## Local result

CPU 0, Deno 2.9.8, generated Prisma 7.10.1, PostgreSQL 15.20 on a private Unix
socket. Each HTTP handler starts a span with an explicit remote parent. A barrier
forces one dispatch tick. An adapter witness pairs each unique SELECT with its
active span ID. This checks ownership even when compact exports omit SQL text.

Source and minified runs each passed under both always-on and always-off root samplers.

| Case | Result per run |
| --- | --- |
| Before attachment | 1/50 correct |
| Attached client A | 50/50 correct |
| Client B, alternating remote flags, either order | 25/25 correct, zero unsampled exports |
| All unsampled | 0/50 exported |
| Two same-parent findUnique calls | 1 physical IN statement |
| Two sibling parents in one trace, all four flag pairs | 2 statements (+1), only sampled parents exported |
| Explicit transaction | Two results in original order |
| Division by zero | One ERROR with no attributes or events |
| Delayed query | Shared disposal promise waited through driver completion |
| Reattached after stale disposal | 50/50 correct |

The isolated generated-client type check used strict mode with isolatedDeclarations
disabled. Seven focused tests, scoped check/lint/fmt, database doc lint and quality:gate
exited zero. The probe server and both clients closed and the private cluster stopped.

## Reproduce

Set PRISMA_TRACE_SOCKET to a disposable PostgreSQL socket directory with a postgres
user and database. The probe creates the project fixture table. Run from repository root.

```sh
scratch=.llm/tmp/trace-2941
probe=.llm/runs/2026-12-16-prisma-attribution/probe.ts
mkdir -p "$scratch"
cp packages/database/tests/fixtures/command-store/schema.prisma "$scratch/"
deno run --frozen -A npm:prisma@7.10.1 generate --schema="$scratch/schema.prisma"
rg -l '"@prisma/client/' "$scratch/.generated" --hidden --no-ignore |
  xargs sed -i 's|"@prisma/client/|"npm:@prisma/client@^7.10.1/|g'
deno bundle --minify --platform deno --packages external --frozen -o "$scratch/min.mjs" "$probe"
for src in "$probe" "$scratch/min.mjs"; do
  taskset -c 0 deno run --frozen -A "$src"
  taskset -c 0 deno run --frozen -A "$src" --drop-roots
done
```

## Limits

The private adapter supports the stock 7.10.1 loader only. A mixed-parent explicit
batch rejects before dispatch. No per-query performance or workload claim. Disabled
overhead, compiled PG18 confirmation, the upstream report, future Drizzle integration,
empty-poll classification by the relay owner and end-to-end span and CPU budgets remain open.
