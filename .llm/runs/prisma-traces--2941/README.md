# Prisma 7 concurrent SQL attribution experiment

Reproduces #2941 on Deno 2.9.8 with Prisma 7.10.1 and PostgreSQL 18.6.
This is an isolated compatibility experiment. No package exports or prototypes change.

## Observations

Each of 50 simultaneous parent spans starts its own one-query Prisma transaction.
Each SQL statement has a distinct alias. The probe checks each result and matches the SQL
text to the expected trace ID. On the baseline, all 50 SQL spans landed in one trace.
Exactly one parent got its own query. Prisma's DataLoader schedules a single next-tick
dispatch across groups. Its single loader obtains the ambient parent at dispatch, even
though each request has already captured its own context. This reproduction does not
depend on HTTP socket scheduling.

| Case | Correct query in correct trace, source | Minified |
| --- | ---: | ---: |
| Original | 1/50 | 1/50 |
| Attached A | 50/50 | 50/50 |
| Attached B | 50/50 | 50/50 |
| Disposed A | 1/50 | 1/50 |
| Reattached A after a stale disposal | 50/50 | 50/50 |

Two concurrent findUnique calls from distinct parents also produced one real SQL IN
query in both runs. The experimental shared batch span has two links and owns that query
under a separate trace ID. No query was duplicated. The probe also checks an unsupported
loader shape and duplicate attachment.

## Sampling counterexample

The probe also supplies remote parents to a parent-based sampler. With alternate
parents sampled, each of the 25 sampled queries had its own trace, and none of the 25
unsampled queries appeared. The result held in both orders, with the root sampler set
to always on or always off, in source and minified builds. An all-unsampled set of 50
independent transactions emitted zero query spans.

For genuine two-parent batches, pg_stat_statements confirmed one physical IN query in
each case. Both builds gave the following results for the experimental linked span.

| Sampled parents | Root always on | Root always off |
| --- | --- | --- |
| Both | 1 SQL span, 2 links on the batch | 0 SQL spans |
| First only | 1 SQL span, 2 links on the batch | 0 SQL spans |
| Second only | 1 SQL span, 2 links on the batch | 0 SQL spans |
| Neither | 1 SQL span, 2 links on the batch | 0 SQL spans |

An independent root makes a separate sampling decision. This can export a query when
both requests opted out, or lose it when both opted in. Even when recorded, that query
does not appear in either request trace. The links preserve both trace IDs and flags,
but cannot satisfy the existing per-request checks. Do not ship this experiment as a
fix for genuine batches. The probe creates no synthetic SQL spans.

## Reproduce

Use an isolated database with the command-store fixture migration applied and pg_stat_statements
preloaded and installed. Supply
COMMAND_POSTGRES_SOCKET (host or socket directory), PGPORT and PGPASSWORD for the postgres
user and database. Run these commands at repository root. The generated client lives under
scratch. Only its bare npm specifiers are qualified for the workspace.

```sh
probe=.llm/runs/prisma-traces--2941
scratch=.llm/tmp/trace-2941
mkdir -p "$scratch"
cp packages/database/tests/fixtures/command-store/schema.prisma "$scratch/"
deno run --frozen -A npm:prisma@7.10.1 generate --schema="$scratch/schema.prisma"
rg -l '"@prisma/client/' "$scratch/.generated" --hidden --no-ignore |
  xargs sed -i 's|"@prisma/client/|"npm:@prisma/client@^7.10.1/|g'
deno bundle --minify --platform deno --frozen --packages external -o "$scratch/min.mjs" "$probe/probe.ts"
for src in "$probe/probe.ts" "$scratch/min.mjs"; do
  deno run --frozen -A "$src"
  deno run --frozen -A "$src" --drop-roots
done
```

## Limits

The test uses application parent spans directly. Test actual HTTP and the compiled
benchmark separately. A generated client needs a consumer type-check configuration
with isolatedDeclarations disabled. The experiment uses private loader methods and
has no production compatibility guarantee. Before shipping, review public attachment
and disposal, mixed sampling, bounded batch links, failure diagnostics, alternative
supported Prisma hooks, and any changes in upstream versions. Upstream reporting and
Drizzle coverage are outstanding. No external issue was filed.
