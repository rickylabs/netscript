# Plan — RFC 0019 W8: Single-Policy Governed `@netscript/mcp` DB Tools & Bottleneck Diagnostics (`#2798`)

- **Wave / Issue:** RFC 0019 W8 — `#2798` (Part of `#2789`, Milestone `37`)
- **Base Commit:** `origin/next` at `3d987ecfe946f24c2030aa4d35ea6d7806c33670`
- **Branch:** `feat/drizzle-w8-mcp-diagnostics`
- **Archetype & Overlays:** Archetype 2 (`packages/mcp`) + `SCOPE-docs.md` (`packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, `docs/site/ai/agent-tooling.md`)
- **Breaking Classification:** `breaking` (tightens `DEFAULT_COMMAND_POLICY` by moving `db generate|migrate|seed` from `allow` to `confirm`, removing legacy `db init|introspect` from `allow`, adding `db push|studio` to `deny`, and expanding `TOOL_NAMES` from 28 to 35).

## 1. Locked Architecture Decisions

### D1 — Three-Tier `CommandPolicy` (`allow` / `confirm` / `deny`) with Deterministic Precedence
- Extend `packages/mcp/src/domain/command-policy.ts`:
  - `export type CommandPolicyTier = 'allow' | 'confirm' | 'deny';`
  - Add optional declarative argument matching on `CommandPolicyRule`:
    - `readonly requireFlag?: string;` (exact flag token required in trailing args, with contradictory `--no-<flag>` / `--<flag>=false` forms rejected)
    - `readonly matchOnlyPositionalArg?: string;` (exact single non-option positional argument required after `prefix`, rejecting extra or conflicting positional args like `db sync status pull` or option-smuggling before the verb)
  - Extend `CommandPolicy` with `readonly confirm?: readonly CommandPolicyRule[];` (optional for backward compatibility with custom injected policies; `DEFAULT_COMMAND_POLICY` populates all three tiers).
  - Extend `CommandPolicyDecision` with `readonly tier: CommandPolicyTier;` and `readonly requiresConfirmation: boolean;` while retaining `readonly allowed: boolean;` (`tier === 'allow'`) and `readonly rule: string;`.
  - **Deterministic Precedence in `decideCommand(policy, path)`:**
    1. Any matching `deny` rule wins unconditionally (`tier: 'deny', allowed: false, requiresConfirmation: false`).
    2. Otherwise evaluate all matching `confirm` and `allow` rules by specificity tuple `(rule.prefix.length, hasArgMatcher ? 1 : 0)`. Highest specificity wins; on ties, **`confirm` beats `allow`** (fail-closed).
    3. Unmatched paths return `{ tier: 'deny', allowed: false, requiresConfirmation: false, rule: 'default_deny' }`.
  - **Canonical `DEFAULT_COMMAND_POLICY` Verb Table (1:1 with RFC 0019 §8.2 & `PublicCliCommandCatalog`):**
    - **`allow` (DB & plugin DB):**
      - `allow_db_list`: `['db', 'list']`
      - `allow_db_plan`: `['db', 'plan']`
      - `allow_db_check`: `['db', 'check']`
      - `allow_db_status`: `['db', 'status']`
      - `allow_db_doctor`: `['db', 'doctor']`
      - `allow_db_sync_status`: `['db', 'sync']` with `matchOnlyPositionalArg: 'status'`
      - `allow_plugin_db_emit_verify`: `['plugin', 'db', 'emit']` with `requireFlag: '--verify'`
      - *(Retained non-DB `allow` rules: `generate`, `contract`, `service list`, `plugin install|list|sync|doctor`, `ui:add|ui:init|ui:list|ui:update`)*
    - **`confirm` (DB & plugin DB):**
      - `confirm_db_add`: `['db', 'add']`
      - `confirm_db_remove`: `['db', 'remove']`
      - `confirm_db_generate`: `['db', 'generate']`
      - `confirm_db_migrate`: `['db', 'migrate']`
      - `confirm_db_deploy`: `['db', 'deploy']`
      - `confirm_db_pull`: `['db', 'pull']`
      - `confirm_db_seed`: `['db', 'seed']`
      - `confirm_db_resolve`: `['db', 'resolve']`
      - `confirm_db_dto_emit`: `['db', 'dto-emit']`
      - `confirm_db_adopt`: `['db', 'adopt']`
      - `confirm_db_sync`: `['db', 'sync']`
      - `confirm_plugin_db_emit`: `['plugin', 'db', 'emit']`
    - **`deny`:**
      - `deny_deploy`: `['deploy']`
      - `deny_init`: `['init']`
      - `deny_marketplace`: `['marketplace']`
      - `deny_db_reset`: `['db', 'reset']`
      - `deny_db_push`: `['db', 'push']`
      - `deny_db_studio`: `['db', 'studio']`
      - `deny_plugin_remove`: `['plugin', 'remove']`
      - `deny_ui_remove`: `['ui:remove']`
    - Legacy `db init` and `db introspect` are removed from `allow` and therefore hit `default_deny`.

### D2 — Single Execution-Boundary Policy Across `execute_command` and Named DB Tools
- Implement `packages/mcp/src/application/db/db-policy-boundary.ts` as the **sole policy gate** used by BOTH `createExecuteCommandFlow` and all 7 named DB tool flows (`db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`, `db_generate`, `db_migrate`, `db_pull`):
  - Maps each named DB tool to its canonical CLI policy tokens:
    - `db_inspect_spaces` -> `['db', 'list']` (`allow`)
    - `db_plan` -> `['db', 'plan']` (`allow`)
    - `db_check` -> `['db', 'check']` (`allow`)
    - `db_export_ddl` -> `['db', 'plan']` (`allow`)
    - `db_generate` -> `['db', 'generate']` (`confirm`)
    - `db_migrate` -> `['db', 'migrate']` (`confirm`)
    - `db_pull` (stage & install) -> `['db', 'pull']` (`confirm` on install; `stage` runs confined scratch preview with read-only introspection and produces `stagedDiffHash` without mutating workspace files, while honoring any `deny` override on `['db', 'pull']` in `policy`!)
  - Closes the `execute_command` bypass: calling `execute_command({ command: 'db migrate', ... })` or `{ command: 'db', args: ['generate'] }` or `{ command: 'db studio' }` or `{ command: 'plugin db emit' }` hits the exact same `deny` / `confirm` / `allow` boundary and cryptographic approval verification as the named tools.

### D3 — Cryptographic Approval Binding (`packages/mcp/src/domain/db/command-approval.ts`)
- Pure Web Crypto (`crypto.subtle` HMAC-SHA256, zero npm deps):
  - `CommandApprovalBinding`: `{ principal, physicalTarget, environment, command, artifactKind: 'planHash' | 'stagedDiffHash', artifactHash, expiresAt, nonce }`.
  - `SignedCommandApproval`: `{ binding: CommandApprovalBinding; signature: string }` (lowercase hex HMAC-SHA256 over unambiguous length-prefixed canonical encoding of all 8 fields).
  - `computeArtifactHash(input: string | Readonly<Record<string, string>>): Promise<string>` — deterministic SHA-256 hex digest over normalized SQL text or sorted `(path, content)` file map.
  - `signCommandApproval(binding, secret)` and `verifyCommandApproval(approval, expected, secret, now)`:
    - Rejects empty/missing secret (`confirmation_required` — never defaults to a hardcoded secret).
    - Rejects missing/malformed approval (`confirmation_required` / `approval_invalid`).
    - Rejects expired `expiresAt` (`approval_expired`).
    - Verifies HMAC-SHA256 via `crypto.subtle.verify` (constant-time).
    - Verifies exact equality of `principal` (non-empty, plus exact match if `expected.principal` is pinned), `physicalTarget`, `environment`, `command`, `artifactKind`, and `artifactHash` with distinct error codes (`approval_target_mismatch`, `approval_environment_mismatch`, `approval_command_mismatch`, `approval_hash_mismatch`, `approval_invalid`).
  - **Server-authoritative expected binding:** For `confirm`-tier commands (both named DB tools and `execute_command`), the server derives `physicalTarget`, `environment`, and `expectedArtifactHash` from `DbControlPlanePort` + server config — never accepting a self-asserted target, environment, or hash from tool arguments. If the server cannot verify the expected artifact hash for a `confirm`-tier mutation, it fails closed before invoking any executor.

### D4 — Confined Staged `db_pull` (`packages/mcp/src/infrastructure/db/confined-pull-stager.ts`)
- Two-phase `db_pull`:
  - `action: 'stage'` (default): runs read-only introspection via `DbControlPlanePort.pullStage`, validates every returned relative path (rejects absolute paths, Windows drive letters, backslashes, NUL/control characters, `..` traversal, empty segments, and symlinks escaping scratch root), writes staged files strictly under `<projectRoot>/.netscript/scratch/db-pull/<stageId>/` verified with `Deno.realPath` containment, computes `stagedDiffHash`, and returns bounded untrusted-data-delimited diff preview + `stageId` + `stagedDiffHash` + `physicalTarget` + `environment` without modifying any workspace source files.
  - `action: 'install'`: requires `stageId`, `destinationDir` (confined strictly inside `<projectRoot>/database/` via normalized path + `Deno.realPath` parent containment; rejects traversal and symlinks), and a verified `SignedCommandApproval` bound to `(principal, physicalTarget, environment, command: 'db pull', artifactKind: 'stagedDiffHash', artifactHash)`. Re-reads and re-hashes the staged directory on disk immediately prior to installation to defeat TOCTOU tampering, then writes atomically and cleans up the stage directory.

### D5 — Untrusted Data Delimiting & Credential/SQL Sanitization (`packages/mcp/src/domain/db/db-sanitization.ts`)
- **`wrapUntrustedDbData(raw: string): UntrustedDbText`:**
  - Strips C0/C1 control characters (preserving `\n` and `\t`), ANSI escape sequences, and Unicode BiDi override/isolate controls (`U+202A–202E`, `U+2066–2069`, `U+200E–200F`, `U+FEFF`).
  - Escapes any literal delimiter sequences inside source data so database identifiers, comments, column defaults, DDL, `missing_hints`, or staged diffs cannot break out of `<<<UNTRUSTED_DB_DATA>>>...<<<END_UNTRUSTED_DB_DATA>>>`.
  - Runs credential/SQL sanitization first so secret sentinels never appear inside untrusted data envelopes either.
- **`sanitizeDbDiagnostics(raw: string): string`:**
  - Scrubs URI credentials (`postgres://`, `postgresql://`, `mysql://`, `mssql://`, `sqlserver://`, `libsql://`, `http://`, `https://`, `redis://`, `rediss://`), query-param secrets (`password`, `pwd`, `authToken`, `token`, `api_key`, `secret`), ADO.NET / KV pairs (`Password=...;`, `Pwd=...;`, `AccessToken=...;`), `Bearer`/JWT/`sk-`/`ghp_` tokens, PostgreSQL `DETAIL: Key (...)=((...))` payloads, and SQL string/dollar-quoted literals (`'...'`, `$$...$$`).
  - Applied uniformly to `execute_command` `outputTail`/errors, all 7 named DB tool outputs and `drizzle-kit` structured error variants, and `analyze_db_bottlenecks` labels/errors.
- **`sanitizeSqlForLabel(statement: string): string`:**
  - Applies `sanitizeDbDiagnostics`, scrubs string literals (`'...'` -> `?`), dollar-quoted literals (`$$...$$` -> `?`), numeric literals in comparison/list/insert positions (`= 123` -> `= ?`, `IN (1, 2)` -> `IN (?)`, `VALUES (...)` -> `VALUES (?)`), collapses whitespace, while preserving trivial healthcheck `SELECT 1`.

### D6 — Narrow `DbControlPlanePort` Without `drizzle-kit` Dependency (`packages/mcp/src/ports/db-control-plane-port.ts`)
- Keeps `@netscript/mcp` 100% free of `drizzle-kit` and `drizzle-orm` (preserving RFC 0019 §10.2 transitive closure ban and zero lockfile churn).
- `WorkspaceDbControlPlane` (`packages/mcp/src/infrastructure/db/workspace-db-control-plane.ts`):
  - `inspectSpaces` and `exportDdl`: pure static reads of `appsettings.json` (credentials redacted) and `database/<engine>/spaces/*/{space.ts,migrations/*.sql,migrations/meta/_journal.json}` — **never executes workspace scripts or dynamically imports generated modules**.
  - `plan`, `check`, `generate`, `migrate`, `pullStage`: invokes the workspace CLI via `CommandExecutorPort` with `--json` + trusted target references (read-only flags for `plan`/`check`/`pullStage`), parses and sanitizes structured receipts + Drizzle Kit error variants, and computes deterministic `planHash` / `stagedDiffHash`.

### D7 — `analyze_db_bottlenecks` Upgrade (`telemetry-aggregation.ts` + `db-bottleneck-remediation.ts` + `db-metrics-snapshot-port.ts`)
- Exact RFC 0019 §6.3 `dbLabel(span)` precedence:
  1. `netscript.kv.operation` (non-empty string)
  2. `${space ? `[${space}] ` : ''}${db.query.summary}` (when `db.query.summary` is non-empty string; `space = span.attributes['netscript.db.space']`)
  3. `${db.operation.name} ${db.collection.name}` (when BOTH are non-empty strings)
  4. `sanitizeSqlForLabel(db.statement)` (when `db.statement` is non-empty string)
  5. `db.operation.name` (when present without collection/statement)
  6. `span.name`
- Pool-wait & CDC WAL lag metrics ingestion:
  - Optional `DbMetricsSnapshotPort` (`packages/mcp/src/ports/db-metrics-snapshot-port.ts`, injectable in `McpCliOptions.dbMetrics` and `createAnalyzeDbBottlenecksFlow(query, now, metricsPort)`), plus extraction of pool/WAL/lock attributes emitted on spans (`db.client.connection.count`, `db.client.connection.pending_requests`, `db.client.connection.use_time`, `netscript.db.pool.wait_ms`, `netscript.db.cdc.lag_ms`, `netscript.db.lock_wait_ms`).
  - Produces optional `metrics?: DbRuntimeMetricsSummary` on `DbBottleneckSummary` — omitted when no metric evidence exists (never fabricates zero).
- Drizzle-native remediation advice (`recommendations?: readonly DbBottleneckRecommendation[]`):
  - `n_plus_one_burst`: `>= 10` identical `SELECT` spans in a single `traceId` -> recommends `db.batch()` or RQB v2 `with:` eager loading.
  - `slow_rqb_fanout`: RQB v2 span (`netscript.db.query_mode === 'rqb'` or RQB summary marker) with `p95 >= 100ms` -> recommends Drizzle Query Builder (`db.select({ ... })`) with explicit columns.
  - `pool_exhaustion`: `poolPendingMax > 0` or `poolWaitMsP95 >= 50` or `poolUseTimeMsP95 >= 500` or `db.connection.timeout`/`unavailable` errors -> recommends shorter transactions, avoiding external I/O inside `db.transaction()`, and sizing `PoolSize`.
  - `lock_wait`: `lockWaitMsMax >= 100` or `db.tx.deadlock_detected`/`db.tx.serialization_failure` errors -> recommends consistent lock order, `FOR UPDATE SKIP LOCKED` (PG/MySQL) or atomic lease columns (SQLite/Turso), and shorter critical sections.
  - `cdc_wal_lag`: `cdcWalLagMsMax >= 1000` or `cdcWalLagMsP95 >= 500` -> recommends `netscript db doctor`, checking PG logical replication slots, and inspecting `@netscript/plugin-streams` consumer throughput.

### D8 — `guidance-concepts.ts` Drizzle Modernization
- Replace the hardcoded Prisma/Turso `application-database` rule in `packages/mcp/src/domain/docs/guidance-concepts.ts` with Drizzle-native concepts aligned to the live Drizzle reference docs already in `docs/site/reference/database-drizzle*/index.md`:
  - `application-database`: Drizzle multi-engine spaces, targets, transactions, and migrations across PostgreSQL, MySQL, MSSQL, SQLite, and Turso.
  - `database-realtime-rls`: PostgreSQL 18 row-level security (`pgPolicy`), extensions, Realtime (`drizzle-pulse`), CDC, and materialized views.
- Update unit fixture Case 4 in `packages/mcp/tests/fixtures/guidance-evaluation.json` (leave frozen `packages/mcp/benchmarks/questions/` untouched).

### D9 — `tool-contracts.ts` Size Hygiene & Public Surface
- Extract docs/guidance input & output shapes from `packages/mcp/src/domain/tool-contracts.ts` into `packages/mcp/src/domain/docs/docs-tool-contracts.ts` and place all 7 named DB tool shapes in `packages/mcp/src/domain/db/db-tool-contracts.ts`.
- Shrinks `src/domain/tool-contracts.ts` from 494 LOC to `< 300` LOC (eliminating its F-1 warning and closing the contract-split half of `mcp-tool-contracts-a8-1102`!).
- Update `TOOL_NAMES` (28 -> 35), `packages/mcp/mod.ts`, `packages/mcp/cli.ts`, `packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, `docs/site/ai/agent-tooling.md`, and regenerate `export-surface-corpus.generated.ts`, `agent-docs-prose.generated.ts`, and `publish-assets.generated.ts`.

## 2. Open-Decision Sweep

| Question | Disposition | Resolution |
| --- | --- | --- |
| Should `db_pull` stage and install be one tool (`action: 'stage' \| 'install'`) or two separate tools? | **Resolved now** | One tool `db_pull` matching the exact 7-tool list in RFC 0019 §8.3 (`db_plan`, `db_check`, `db_inspect_spaces`, `db_export_ddl`, `db_generate`, `db_migrate`, `db_pull`), with `action?: 'stage' \| 'install'` defaulting to `'stage'` (read-only confined preview returning `stagedDiffHash`), and `'install'` requiring verified `SignedCommandApproval` bound to `stagedDiffHash`. |
| Should `CommandPolicy.confirm` be required or optional on the TypeScript interface? | **Resolved now** | Optional (`readonly confirm?: readonly CommandPolicyRule[]`) so existing callers constructing `{ allow, deny }` keep compiling cleanly, while `DEFAULT_COMMAND_POLICY` explicitly populates all three tiers (`allow`, `confirm`, `deny`). |
| Should `packages/mcp` depend on `@netscript/database-drizzle/control-plane` directly? | **Resolved now** | **No.** RFC 0019 §10.2 prohibits `drizzle-kit` outside `@netscript/database-drizzle/control-plane`. `@netscript/mcp` defines pure `DbControlPlanePort` and delegates workspace CLI execution via `CommandExecutorPort` + static file inspection. |
| Should `packages/mcp/benchmarks/questions/` be edited for Drizzle concepts? | **Resolved now** | **No — frozen.** Only `packages/mcp/src/domain/docs/guidance-concepts.ts` and unit test fixture `packages/mcp/tests/fixtures/guidance-evaluation.json` are updated in W8. |
| How does `db_export_ddl` work without executing workspace modules? | **Resolved now** | Default `WorkspaceDbControlPlane.exportDdl` reads committed SQL migrations / statically parsed `migrations.generated.ts` SQL strings without dynamic `import()`; custom `DbControlPlanePort` implementations may supply Kit `exportSql` output. |
| Where do pool-wait and CDC WAL lag metrics come from when Aspire's read API is `dashboard_only`? | **Resolved now** | Dual path: optional injected `DbMetricsSnapshotPort` (native OTel/sidecar ingestion) PLUS span/log attribute extraction (`db.client.connection.*`, `netscript.db.pool.wait_ms`, `netscript.db.cdc.lag_ms`, `netscript.db.lock_wait_ms`). Omitted cleanly when absent so zeros are never fabricated. |

## 3. Ordered Commit Slices (5 Slices `< 30`)

### Slice 1 — Domain Contracts, Three-Tier Policy, Cryptographic Approvals & Sanitization
- **Files:**
  - `packages/mcp/src/domain/command-policy.ts`
  - `packages/mcp/src/domain/db/command-approval.ts` (new)
  - `packages/mcp/src/domain/db/db-sanitization.ts` (new)
  - `packages/mcp/src/domain/db/db-tool-contracts.ts` (new)
  - `packages/mcp/src/domain/docs/docs-tool-contracts.ts` (new)
  - `packages/mcp/src/domain/tool-types.ts`
  - `packages/mcp/src/domain/tool-contracts.ts`
  - `packages/mcp/src/ports/db-control-plane-port.ts` (new)
  - `packages/mcp/src/ports/db-metrics-snapshot-port.ts` (new)
- **Proves:** Three-tier `CommandPolicy` (`allow`/`confirm`/`deny`), HMAC-SHA256 approval binding `(principal, physicalTarget, environment, command, artifactKind, artifactHash, expiresAt, nonce)`, untrusted-data delimiting + credential/SQL scrubbing, 35-tool contracts with `tool-contracts.ts < 300 LOC`, and zero `drizzle-kit` imports.
- **Gate:** `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/mcp --ext ts`

### Slice 2 — Unified Policy Boundary, Confined `db_pull` Stager, Named DB Flows & `execute_command` Hardening
- **Files:**
  - `packages/mcp/src/application/db/db-policy-boundary.ts` (new)
  - `packages/mcp/src/application/db/db-read-flows.ts` (new)
  - `packages/mcp/src/application/db/db-mutate-flows.ts` (new)
  - `packages/mcp/src/application/db/db-flows.ts` (new)
  - `packages/mcp/src/application/flows/execute-command-flow.ts`
  - `packages/mcp/src/infrastructure/db/confined-pull-stager.ts` (new)
  - `packages/mcp/src/infrastructure/db/workspace-db-control-plane.ts` (new)
  - `packages/mcp/src/application/tool-registry.ts`
  - `packages/mcp/mod.ts`
  - `packages/mcp/cli.ts`
- **Proves:** Identical `allow`/`confirm`/`deny` enforcement across `execute_command` and all 7 named DB tools, zero bypass, cryptographic approval verification with server-derived target/environment/hash, confined scratch `db_pull` rejecting path/symlink escapes and TOCTOU tampering, untrusted data delimiting, and full output/error sanitization.
- **Gate:** `deno test --allow-all --unstable-kv packages/mcp/tests/db-command-policy_test.ts packages/mcp/tests/command_flows_test.ts packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts`

### Slice 3 — `analyze_db_bottlenecks` Upgrade & `guidance-concepts.ts` Drizzle Modernization
- **Files:**
  - `packages/mcp/src/domain/db/db-bottleneck-remediation.ts` (new)
  - `packages/mcp/src/domain/telemetry/telemetry-summaries.ts`
  - `packages/mcp/src/domain/telemetry/telemetry-analysis-schemas.ts`
  - `packages/mcp/src/application/telemetry-aggregation.ts`
  - `packages/mcp/src/application/flows/analyze-db-bottlenecks-flow.ts`
  - `packages/mcp/src/domain/docs/guidance-concepts.ts`
  - `packages/mcp/tests/fixtures/guidance-evaluation.json`
- **Proves:** Exact 6-branch `dbLabel` precedence (`netscript.kv.operation` -> `[space] db.query.summary` -> `db.operation.name db.collection.name` -> sanitized legacy `db.statement` -> `db.operation.name` -> `span.name`), distinct grouping across queries/spaces, pool-wait & CDC WAL lag metrics ingestion without fabricated zeros, Drizzle-native remediation advice (`n_plus_one_burst`, `slow_rqb_fanout`, `pool_exhaustion`, `lock_wait`, `cdc_wal_lag`), and Drizzle-native guidance concept routing.
- **Gate:** `deno test --allow-all --unstable-kv packages/mcp/tests/db-bottlenecks_test.ts packages/mcp/tests/telemetry-aggregation_test.ts packages/mcp/tests/telemetry-flows_test.ts packages/mcp/tests/guidance-evaluation_test.ts`

### Slice 4 — Comprehensive Adversarial & Parity Tests (`db-command-policy_test.ts`, `db-bottlenecks_test.ts`, CLI Parity)
- **Files:**
  - `packages/mcp/tests/db-command-policy_test.ts` (new — W8 required gate)
  - `packages/mcp/tests/db-bottlenecks_test.ts` (new — W8 required gate)
  - `packages/mcp/tests/command_flows_test.ts` (updated for three-tier `DEFAULT_COMMAND_POLICY`)
  - `packages/mcp/tests/registry_test.ts` (updated 28 -> 35 tools)
  - `packages/mcp/tests/guidance-contract_test.ts` (updated 28 -> 35 tools)
  - `packages/mcp/tests/stdio_test.ts` (updated 28 -> 35 tools)
  - `packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts` (extended to cover `confirm` tier + W8 verb assertions)
- **Proves:** Zero writes with mismatched/expired/tampered/wrong-target/wrong-env/wrong-principal/wrong-hash approval; identical policy decisions on `execute_command` vs named DB tools; `db studio` & `db push` & `db reset` denied; `plugin db emit --verify` allowed vs `plugin db emit` confirm; `db sync status` allowed vs `db sync pull/push` confirm; zero path/symlink escapes and zero TOCTOU installs in `db_pull`; zero leaked credential/SQL sentinels across `execute_command`, all 7 DB tools, Kit errors, and bottleneck labels; zero policy alteration by prompt-injection payloads in DB comments/identifiers/defaults/hints; every `dbLabel` precedence branch + pool/WAL metrics + all 5 remediation rules.
- **Gate:** `deno test --allow-all --unstable-kv packages/mcp/tests/ packages/cli/src/public/features/agent/mcp/`

### Slice 5 — Docs, Generated Carriers, JSR & Quality Gate Sweep
- **Files:**
  - `packages/mcp/README.md`
  - `docs/site/reference/mcp/index.md`
  - `docs/site/ai/agent-tooling.md`
  - `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` (regenerated)
  - `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` (regenerated)
  - `packages/mcp/src/publish-assets.generated.ts` (regenerated)
  - `.llm/runs/rfc-0019-w8/worklog.md` & `drift.md`
- **Proves:** 35-tool docs parity, `docs:copy` clean prose, `docs:exports-drift` clean, `doc:lint --root packages/mcp` zero errors, `check:mcp-export-corpus` / `check:publish-assets` / `check:agent-docs-prose` clean, `quality:gate` + `quality:cli` clean, `publish:dry-run` clean.
- **Gate:** Full W8 verification matrix (Section 5 below).

## 4. Risk Register

| Risk | Likelihood | Impact | Mitigation |
| --- | :---: | :---: | --- |
| `command-policy-parity_test.ts` breaks if `db sync status` or `plugin db emit --verify` puts flags/args into `rule.prefix` | Medium | High | Keep `rule.prefix` strictly equal to Cliffy command paths (`['db', 'sync']`, `['plugin', 'db', 'emit']`) and express flag/positional matching in declarative rule fields; extend parity test to check all 3 tiers. |
| `execute_command` bypass via arg smuggling (`db sync status pull`, `plugin db emit --verify=false`, `db --db main migrate`) | High | High | Normalize tokens consistently, check exact `--verify` without contradictory negation, require `status` to be the sole positional arg for `db sync status`, and enforce `deny > (prefixLen, argCond) with confirm > allow > default_deny`. |
| TOCTOU or symlink escape during `db_pull` stage/install | Medium | High | Validate every path segment before I/O, verify `Deno.realPath` containment inside `.netscript/scratch/db-pull/<stageId>` and `<projectRoot>/database/`, and re-hash staged directory contents immediately before install. |
| Legacy `db.statement` sanitizer breaking `SELECT 1` in existing `telemetry-aggregation_test.ts` | Medium | Medium | Scrub credentials, PG `DETAIL:`, string/dollar literals, and bind values in `=`/`IN`/`VALUES` while preserving trivial `SELECT 1`; verify both existing test and adversarial sentinel suite. |
| `tool-contracts.ts` exceeding 500 LOC F-1 error ceiling when adding 7 new tools | High | Medium | Extract docs/guidance schemas to `src/domain/docs/docs-tool-contracts.ts` and place DB schemas in `src/domain/db/db-tool-contracts.ts`, shrinking `tool-contracts.ts` under 300 LOC. |
| `guidance-evaluation_test.ts` failing after removing Prisma/Turso concept | High | Medium | Update unit fixture Case 4 in `packages/mcp/tests/fixtures/guidance-evaluation.json` to test Drizzle multi-engine guidance against live embedded Drizzle reference docs; leave frozen `benchmarks/questions/` untouched. |
| `deno doc --lint` `private-type-ref` or missing JSDoc on newly exported symbols | Medium | High | Export every referenced parameter/return type from `packages/mcp/mod.ts` (and re-export via `cli.ts`), annotate all exports explicitly (`isolatedDeclarations`-safe), and run `deno task doc:lint --root packages/mcp`. |
| MCP generated carriers (`export-surface-corpus`, `agent-docs-prose`, `publish-assets`) drifting after doc/export updates | High | High | Regenerate all 3 carriers cleanly in Slice 5 and run `check:mcp-export-corpus`, `check:agent-docs-prose`, `check:publish-assets`, and `docs:exports-drift`. |

## 5. Gate Set Selected (Archetype 2 + `SCOPE-docs.md`)

- **Fitness Gates (`archetype-gate-matrix.md` Arch 2):** F-1, F-2, F-3, F-4, F-5, F-6, F-7, F-8, F-9, F-10, F-11, F-12, F-14, F-15, F-16, F-17, F-18, F-19, F-21 (`F-13`: `n/a` — not a runtime/saga package).
- **W8 Required Acceptance Gates (`#2798` & RFC 0019 W8):**
  - `deno test --allow-all --unstable-kv packages/mcp/tests/db-command-policy_test.ts packages/mcp/tests/db-bottlenecks_test.ts`
  - `deno task doc:lint --root packages/mcp`
- **Scoped Package & Repo Gates:**
  - `deno test --allow-all --unstable-kv packages/mcp/tests/ packages/cli/src/public/features/agent/mcp/`
  - `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/mcp --ext ts`
  - `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/mcp --ext ts`
  - `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/mcp --ext ts`
  - `deno task quality:gate` (`quality:scan` + `arch:check`) & `deno task quality:cli`
  - `deno task docs:copy packages/mcp/README.md docs/site/reference/mcp/index.md docs/site/ai/agent-tooling.md`
  - `deno task docs:exports-drift`
  - `deno task check:mcp-export-corpus && deno task check:agent-docs-prose && deno task check:publish-assets`
  - `deno task --cwd packages/mcp publish:dry-run` (and workspace `deno task publish:dry-run`)
  - Release-gate class (`scaffold.runtime` / `e2e-cli-prod`): `n/a` locally (no scaffold templates, DB wiring, Aspire helpers, or plugin copy-mode changes; full CI `ci:full` will run all suites including `agent-mcp-stdio_test.ts`).

## 6. JSR Readiness Rubric (`jsr-audit`)

Applied to the planned `@netscript/mcp` public surface across all 4 entrypoints (`./mod.ts`, `./cli.ts`, `./docs.ts`, `./openapi-projection.ts`):

| JSR Check | Planned Posture | Verification |
| --- | --- | --- |
| Required metadata (`name`, `version`, `description <= 250`, `exports`) | Unchanged (`@netscript/mcp@0.0.12`, 4 entrypoints, description 92 chars) | `deno.json` + `publish:dry-run` |
| No slow types / explicit signatures | Every new exported function, constant, and interface carries explicit type annotations; zero inferred public return types | `deno publish --dry-run` + `deno task doc:lint --root packages/mcp` |
| Zero `private-type-ref` / complete JSDoc | Every referenced type (`CommandPolicyTier`, `CommandApprovalBinding`, `SignedCommandApproval`, `ApprovalVerificationResult`, `UntrustedDbText`, `DbControlPlanePort`, `DbMetricsSnapshotPort`, `DbRuntimeMetricsSummary`, `DbBottleneckRecommendation`, etc.) exported publicly from `mod.ts` (and re-exported by `cli.ts`) with full symbol + field JSDoc | `run-deno-doc-lint.ts --root packages/mcp --pretty` (`0` errors) |
| Clean file list (`publish.include`/`exclude`) | New modules live under `src/**/*.ts`, tests under `tests/*_test.ts` (already excluded by `publish.exclude`) | `deno task --cwd packages/mcp publish:dry-run` |
| ESM only & zero `drizzle-kit` / npm additions | Zero new dependencies, zero `require()`, zero `declare global`, zero `with { type: 'text'\|'json' }` in published source, zero top-level `fromFileUrl`, zero self-referential `@netscript/mcp/*` imports | `deno task quality:gate` + manual audit |
| `@module` JSDoc + README parity | All 4 entrypoints retain `@module` docs; `README.md` updated to 35 tools with examples and three-tier policy table | `registry_test.ts` + `docs:copy` |

## 7. Deferred Scope (Explicit)

- **W9 (`#2799`):** Prisma decommissioning outside `@netscript/mcp` (removing `@netscript/prisma-adapter-mysql`, legacy `db init`/`introspect`/`validate` Prisma paths, `DatabaseAdapter<TClient>`, AP-17 closure, doctrine row move to removed provenance).
- **W10 (`#2800`):** Full `docs/site/` Prisma-to-Drizzle corpus rewrite (67 files / 437 lines), consumer skills dogfooding, guarded runtime 5-run benchmark vs W0 baseline, and release canary pair.
- **`#3075`:** Finance starter on Drizzle v1.
- **Native Aspire Dashboard Metrics HTTP Endpoint:** Aspire's supported dashboard API currently reports `nativeMetrics: 'dashboard_only'`; W8 adds the clean `DbMetricsSnapshotPort` ingestion interface + span/log metric attribute extraction without modifying Aspire's external dashboard protocol.
