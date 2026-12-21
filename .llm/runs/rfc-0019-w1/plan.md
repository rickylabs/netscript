# RFC 0019 W1 · Database contracts

[Issue 2791](https://github.com/rickylabs/netscript/issues/2791) follows [W0](../rfc-0019-w0/research.md).
See the [current baseline](research.md). This is Archetype 2, with browser requirements for the
contracts entry point. Target next. No release or root dependency changes.

## Locked decisions and open-decision sweep

- Resolve now. Use `/contracts` for fixed DbError messages, codes, retryability, actionable guidance,
  HTTP and RPC mappings and requireRow. Do not accept driver detail or causes. The entry point
  and its transitive graph use only local contracts and Web APIs. Keep the root export count
  unchanged. Use `/ports` for seven independent responsibilities, TX_BRAND, DbTransactionHandle,
  capabilities and dialect. Put supporting operation records in `/ports/operations`. Keep each
  changed barrel at 20 names or fewer. Preserve the old command contracts, adapter exports and PG
  normalizer. Existing root breadth and Prisma deletion belong to W9.
- Resolve now. Server-only `/runtime` owns DbExecutionContext, its trusted binding and access,
  and createTransactionScope for adapter composition. Register named probes for identity and
  transaction frames in the RFC 0011 global Set, without a service import. Use per-port issuer
  identity, a per-checkout root with a private connection identity, one ambient frame per callback
  and a WeakMap keyed by the actual frozen handle. A brand alone grants nothing. Match issuer,
  connection, target, tenant and actor, active leaf and allowed spaces at each use. Reject copied
  handles, switched bindings, overlapping siblings, wider children, detached frames, abort and
  use after resolve or reject. Run callbacks once. Restore a live parent only after child exit.
- Resolve now. Export dependency-free `normalizeMysqlConnectionString` and
  `normalizeMssqlConnectionString` from their own subpaths. Map Server/Host, Port, User ID/UID/
  Username, Password/Pwd and Database, plus Data Source and Initial Catalog for SQL Server.
  Accept quoted delimiters, validated ports and SQL Server tcp:host,port. Return typed connection
  settings. MySQL uses host, port, user, password, database and optional explicit TLS mode.
  MSSQL uses server, port, user, password, database and options for Encrypt and
  TrustServerCertificate, defaulting to encryption and certificate validation. Reject malformed
  syntax, missing required settings, unknown or duplicate aliases, conflicting port sources,
  unsupported modes and invalid flags. Errors never include inputs. W7 maps settings to drivers.
- Safe to defer. W3 owns SQL commands, physical discard and in-flight cancellation. W4 owns durable
  CDC delivery. W5 owns verified principal extraction. W6 and W7 wire the normalizers to Aspire.
  W9 retires legacy Prisma. W10 verifies published artifacts. No unresolved W1 design decision.

## JSR audit before slicing

Use the current scoped name, exact lockstep version, Apache-2.0 license, description within 250
characters, explicit ESM export targets and publish allowlist. Document Deno 2.9+, Node 22/24
and browser contracts. Every new entry point needs module docs and an example. Document all
symbols, parameters and results. Named types and explicit field and function annotations prevent
slow types, especially for unique symbols, mapping tables and factories. Keep isolated declarations
enabled. Check shipped source paths and exclude tests and private files. No new dependencies.
OIDC provenance and cold published imports require the later release workflow.

## Export map and compiler coverage

The package keeps its existing 15 entry points, including `./ports` at `./ports/mod.ts`.
Add these five mappings to `packages/database/deno.json` as their slices land.

| Slice | Export | Source and literal argument to tasks.check |
| --- | --- | --- |
| 1 | `./contracts` | `./src/contracts/mod.ts` |
| 1 | `./ports/operations` | `./src/ports/operations.ts` |
| 2 | `./runtime` | `./src/runtime/mod.ts` |
| 3 | `./connection-strings/mysql` | `./connection-strings/mysql.ts` |
| 3 | `./connection-strings/mssql` | `./connection-strings/mssql.ts` |

Append each source to the existing explicit `tasks.check` command in the same commit as its export.
Keep all 15 existing arguments and `--unstable-kv`. The final check covers 20 entry points.
The existing publish globs include each location. Verify the actual dry-run file list.
Only exported paths may use a new `mod.ts`. Declare the seven ports in `src/ports/kernel.ts`
and re-export them by name through `ports/mod.ts`. No internal `src/ports/mod.ts` or new
sub-barrel. Preserve the eight existing names on `/ports` and add only the seven ports,
TX_BRAND, DbTransactionHandle, DbDialect and DbCapabilities, for 19 total. Keep physical driver
types out of the entire new graph.

## Ordered commits and proof

Paths in each file list are relative to `packages/database` unless otherwise specified. Run
the commands from the repository root. In slices 1 through 3 run both
`deno task --cwd packages/database check` and
`deno test --allow-all --unstable-kv packages/database/tests/check-task-coverage_test.ts`
before committing. The latter compares every mapped source with the actual compiler arguments.

1. **Contracts and ports.** Edit `deno.json`, `README.md`, `src/contracts/{mod,error}.ts`,
   `ports/mod.ts`, `src/ports/{kernel,operations}.ts` and `tests/{contracts-browser,ports}_test.ts`.
   Verify fixed transport mapping, type separation, retained commands and browser closure with
   `deno test --allow-all --unstable-kv packages/database/tests/contracts-browser_test.ts packages/database/tests/ports_test.ts`.
   Clear all 14 existing README findings in this slice and check F-21 below.
2. **Server context.** Edit `deno.json`, `src/runtime/{mod,context,transaction}.ts` and
   `tests/transaction-scope_test.ts`. Prove both probes, copied and stale refusal, nesting,
   cancellation and request isolation with
   `deno test --allow-all --unstable-kv packages/database/tests/transaction-scope_test.ts`.
3. **Connection settings.** Edit `deno.json`, `connection-strings/{mysql,mssql,ado-net}.ts`
   and `tests/ado-net_test.ts`. The new shared parser imports `tokenizeAdoNetConnectionString`
   directly from `../adapters/connection-strings/tokenize-ado-net.ts`. Keep that tokenizer, both
   PostgreSQL implementation files and the CLI generator unchanged. The generator embeds the
   tokenizer in the PostgreSQL template. Never import a Prisma adapter into the parser.
   Prove canonical input, aliases, malformed input, TLS policy, credential redaction and the
   existing PostgreSQL and CLI behavior with
   `deno test --allow-all --unstable-kv packages/database/tests/ado-net_test.ts packages/database/tests/postgres-connection-string_test.ts packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts`.
   Require `deno task check:assets-barrel` to leave the generated CLI template unchanged.
4. **Consumers and generated evidence.** Finalize `README.md`. From the repository root, use
   `deno task gen:mcp-export-corpus` for
   `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` and
   `deno task gen:publish-assets` for linked generated assets if needed. Verify with
   `deno task check:mcp-export-corpus` and `deno task check:publish-assets`. Review generated
   diffs and exclude unrelated drift. Do not touch the frozen MCP question set.
   Record checks in `.llm/runs/rfc-0019-w1/worklog.md`. Run all gates below before promotion.

## Risks and mitigation

| Risk | Control |
| --- | --- |
| A browser pulls Prisma through a barrel | Restrict the full Deno graph to local contract files. |
| A forged or delayed handle reaches another frame | Test object identity, async ancestry, abort, concurrent roots, siblings and children. |
| A parser drops TLS or credentials | Use an explicit key allowlist and quoted inputs. Reject unsupported settings and assert redaction. |
| Public export drift breaks existing consumers | Retain commands and run the old tests, imports, JSR dry run and generated assets check. |
| A sibling lane changes next | Use the shared integration script before submission and repeat affected checks. |

## Gate matrix

- F-1 through F-4, F-8, F-10 through F-12, F-14 through F-18. Run `deno task arch:check` and
  review file size, tokenizer reuse, import direction, Error inheritance, no lib overrides, test
  shape, names, folders, logs, no upstream re-exports, class co-location and public barrels.
  F-13 and CLI-specific shape checks do not apply to these integrations.
- F-5 through F-7. Audit symbols and shipped files, run `deno task doc:lint --root packages/database`
  and `deno task publish:dry-run --member packages/database`. Require zero slow types and diagnostics.
- F-9 and F-21. Document permissions for each new surface in README.md. Rewrite the 13 dash
  findings and the one hardcoded version in the existing copy. Require zero findings from
  `deno task docs:copy packages/database/README.md` and a passing `deno task docs:copy`.
  The targeted command ignores the baseline. Do not increase or bypass any allowance.
- F-19. Run `deno task --cwd packages/database check`, `deno test --allow-all --unstable-kv packages/database/tests/`,
  and `deno test --allow-all packages/database/tests/contracts-browser_test.ts` using `deno info --json`
  to inspect the actual browser graph. Run both `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/database --ext ts,tsx`
  and `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/database --ext ts,tsx`.
- Consumer and runtime. Exercise mapped imports with `deno eval --frozen` and local source entries
  via `node --experimental-strip-types --input-type=module`. Run
  `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`, independent review, threads
  and CI before merge. Record any unavailable version separately. Never publish in this lane.
