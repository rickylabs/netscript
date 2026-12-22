# Plan — RFC 0019 W8: Single-Policy Governed `@netscript/mcp` DB Tools & Bottleneck Diagnostics (`#2798`)

- **Wave / Issue:** RFC 0019 W8 — `#2798` (Part of `#2789`, Milestone `37`)
- **Base Commit:** `origin/next` at `3d987ecfe946f24c2030aa4d35ea6d7806c33670`
- **Branch:** `feat/drizzle-w8-mcp-diagnostics`
- **Archetype & Overlays:** Archetype 2 (`packages/mcp`) + Archetype 6 CLI slice (`packages/cli` DB verbs & MCP host wiring) + `SCOPE-docs.md` (`packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, `docs/site/ai/agent-tooling.md`)
- **Breaking Classification:** `breaking` (tightens `DEFAULT_COMMAND_POLICY`, moves `db generate|migrate|deploy|seed|pull|resolve|dto-emit|adopt|add|remove|sync` and `plugin db emit` to `confirm`, removes `db init|introspect` from `allow`, denies `db studio|push|reset`, and expands `TOOL_NAMES` 28 → 35).

## 1. Locked Architecture Decisions

### D1 — Three-Tier `CommandPolicy` (`allow` / `confirm` / `deny`) with Strict Cliffy-Matched Token Grammar
- Extend `packages/mcp/src/domain/command-policy.ts`:
  - `export type CommandPolicyTier = 'allow' | 'confirm' | 'deny';`
  - `CommandPolicy` adds optional `readonly confirm?: readonly CommandPolicyRule[];` (optional for backward compatibility with custom caller policies; `DEFAULT_COMMAND_POLICY` explicitly populates all three tiers).
  - `CommandPolicyDecision` returns `{ tier, allowed, requiresConfirmation, rule }` where `allowed === (tier === 'allow')` and `requiresConfirmation === (tier === 'confirm')`.
  - **Strict Token-Grammar Matcher on `CommandPolicyRule`** (eliminates `B1` bypasses):
    ```ts
    export interface CommandPolicyArgMatcher {
      /** Exact first token immediately after `prefix` required (e.g. `'status'` for `db sync status`). */
      readonly firstToken?: string;
      /** Exact boolean flag token required among recognized options (e.g. `'--verify'`). */
      readonly requireFlag?: string;
      /** Exact allowlisted options that consume the immediately following token as a value. */
      readonly valueOptions: readonly string[];
      /** Exact allowlisted standalone boolean flags (excluding `--no-*` / `=false` negations). */
      readonly booleanOptions: readonly string[];
    }
    ```
  - **Evaluation rules for `argMatcher` (fail-closed to `confirm` on any anomaly):**
    1. Reject `--` anywhere in trailing tokens (defeats `plugin db emit -- --verify` and `db sync -- status`).
    2. If `firstToken` is set, require `trailing[0] === firstToken` and start option scan at index `1` (defeats `db sync --db status`, `db sync -- status`, bare `db sync`, and allows `db sync status --db main --json`).
    3. Scan remaining tokens strictly against `valueOptions` and `booleanOptions`:
       - If token is in `valueOptions`: require a following value token (not missing) and advance index by `2` — so `plugin db emit --plugin --verify` (or `--emission --verify`, `--dialect --verify`) consumes `--verify` as the option value and NEVER sets `hasRequiredFlag`!
       - If token matches `<opt>=<val>` where `<opt>` is in `valueOptions`: advance by `1`.
       - If token is in `booleanOptions`: if `token === requireFlag`, set `hasRequiredFlag = true`; advance by `1`.
       - Any unrecognized flag, `--no-*`, `--<bool>=*`, or unexpected extra positional token (e.g. `db sync status pull`) fails the matcher so evaluation falls through to `confirm`!
    4. If `requireFlag` is set, require `hasRequiredFlag === true`.
  - **Deterministic Precedence in `decideCommand(policy, path)`:**
    1. Any matching `deny` rule wins unconditionally.
    2. Among matching `confirm` and `allow` rules, pick highest `(prefix.length, argMatcher ? 1 : 0)`; ties resolve to **`confirm`** (fail-closed).
    3. Unmatched paths return `{ tier: 'deny', allowed: false, requiresConfirmation: false, rule: 'default_deny' }`.
  - **Canonical `DEFAULT_COMMAND_POLICY` Table (1:1 with RFC 0019 §8.2 & `PublicCliCommandCatalog`):**
    - `allow` (DB): `db list`, `db plan`, `db check`, `db status`, `db doctor`, `db sync` (`firstToken: 'status'`, `valueOptions: ['--db', '--target', '--project-root']`, `booleanOptions: ['--json']`), `plugin db emit` (`requireFlag: '--verify'`, `valueOptions: ['--plugin', '--dialect', '--emission']`, `booleanOptions: ['--verify', '--json']`). *(Non-DB `allow` rules preserved: `generate`, `contract`, `service list`, `plugin install|list|sync|doctor`, `ui:add|ui:init|ui:list|ui:update`.)*
    - `confirm` (DB): `db add`, `db remove`, `db generate`, `db migrate`, `db deploy`, `db pull`, `db seed`, `db resolve`, `db dto-emit`, `db adopt`, `db sync`, `plugin db emit`.
    - `deny`: `deploy`, `init`, `marketplace`, `db reset`, `db push`, `db studio`, `plugin remove`, `ui:remove`.
    - Legacy `db init` and `db introspect` are removed from `allow` → `default_deny`.

### D2 — Single Execution-Boundary Policy, Argument Refusal/Confinement & Shared CLI Enforcement
- Implement `packages/mcp/src/application/db/db-policy-boundary.ts` shared identically by:
  1. `execute_command` (`execute-command-flow.ts`)
  2. All 7 new named DB tools (`db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`, `db_generate`, `db_migrate`, `db_pull`) — alongside existing read-only `analyze_db_bottlenecks` (8 governed DB tools total per RFC 0019 §8.3)
  3. Both MCP host compositions: standalone `packages/mcp/cli.ts` (`createMcpCliServer`) AND CLI-hosted `packages/cli/src/public/features/agent/mcp/run-agent-mcp.ts` (`createAgentMcpOptions`).
- **Untrusted Option Refusal & Path Confinement at Boundary (`B2`):**
  - **Unconditionally refuse `--url` / `--url=...`** on ALL `db *` commands (both `allow` and `confirm` tiers, both `execute_command` and named tools) with `code: 'untrusted_target_override'` (enforces RFC 0019 §8.3 *"trusted target references"*).
  - **Refuse `--project-root` / `--project-root=...` escaping server `projectRoot`**: if supplied, its resolved `realpath` MUST equal the server's bound `projectRoot` (otherwise `code: 'untrusted_path_override'`); MCP always injects `--project-root <realProjectRoot>` and sets subprocess `cwd: realProjectRoot`.
  - **Confine `--plugin` and `--emission` on `plugin db emit`** (both `--verify` and write): resolve `realpath` of path (or parent dir) and enforce strict containment inside server `projectRoot` (rejecting absolute escapes, `..`, and symlink escapes with `code: 'untrusted_path_override'`).
  - **Refuse `--stage-dir` outside `.netscript/scratch/db-pull/`** if passed via `execute_command`.
- **Shared CLI / Aspire `<target>-cli` Enforcement (`B9`):**
  - Export `DEFAULT_COMMAND_POLICY` / `decideCommand` from `@netscript/mcp` and wire a shared governed-policy check into `packages/cli/src/public/features/db/operations/drizzle-cli-runtime.ts` (and `db-operation-command.ts`): when `NETSCRIPT_DB_GOVERNED_POLICY=1` (set by MCP subprocesses and available to Aspire `<target>-cli` / CI), the CLI enforces the identical `DEFAULT_COMMAND_POLICY` (`studio`/`push`/`reset` denied fail-closed; `migrate`/`deploy` requiring `--expected-digest` + `--expected-target`!). Interactive human terminal runs keep standard TTY prompts (exit code `3` on interactive abort per RFC 0019 §8.2; recorded cleanly in `drift.md`).

### D3 — Cryptographic Approval Binding, Issuer/Secret Isolation, Mandatory Principal & Single-Use Nonce Store (`B2`, `B3`, `B4`)
- Pure Web Crypto (`crypto.subtle` HMAC-SHA256, zero npm deps) in `packages/mcp/src/domain/db/command-approval.ts`:
  - `CommandApprovalBinding`:
    ```ts
    export interface CommandApprovalBinding {
      readonly principal: string; // mandatory non-empty identifier (/^[a-zA-Z0-9._:@/-]{1,128}$/)
      readonly physicalTarget: string; // credential-free fingerprint from the connecting runtime (e.g. postgres://host:5432/db)
      readonly environment: string; // server-bound environment (options.approvalEnvironment ?? NETSCRIPT_ENV ?? 'development')
      readonly command: string; // canonical command path (e.g. 'db migrate', 'db remove')
      readonly argsDigest: string; // SHA-256 hex of length-prefixed canonical arguments (binds every flag/arg!)
      readonly artifactKind: 'planHash' | 'stagedDiffHash' | 'commandArgsHash';
      readonly artifactHash: string; // SHA-256 hex of server-derived artifact
      readonly expiresAt: string; // ISO-8601 expiry timestamp
      readonly nonce: string; // unique single-use nonce (/^[a-zA-Z0-9_-]{8,128}$/)
    }
    ```
  - **Issuer & Secret Boundary (`B4`):**
    - Approvals are minted out-of-band by the outer operator/host (e.g. CLI/IDE confirmation UX calling `signCommandApproval`) holding `NETSCRIPT_MCP_APPROVAL_SECRET` or injected `McpCliOptions.approvalSecret`. No MCP tool ever reads or returns the secret.
    - `SpawnCommandExecutor` adds `stripEnvKeys` (defaulting to `['NETSCRIPT_MCP_APPROVAL_SECRET']` plus any `*_APPROVAL_SECRET` env key) and passes a scrubbed `env` + `clearEnv: true` to child subprocesses so neither child scripts nor the agent can read the signing secret!
    - When `approvalSecret` is unset/empty, ALL `confirm`-tier commands fail closed (`confirmation_required`).
  - **Mandatory `principal` & Allowlist (`B4`):**
    - `binding.principal` is ALWAYS required and validated against `/^[a-zA-Z0-9._:@/-]{1,128}$/`.
    - `McpCliOptions` adds `allowedPrincipals?: readonly string[]` (also configurable via `NETSCRIPT_MCP_ALLOWED_PRINCIPALS` comma-separated). When non-empty, `binding.principal` MUST match one of `allowedPrincipals` (`approval_principal_denied`). Every verified `principal` + `nonce` is recorded in the audit receipt.
  - **Single-Use Replay Protection (`B4`):**
    - `CommandApprovalNonceStore` port (`has(nonce)`, `consume(nonce, expiresAtMs)`) with default bounded `MemoryApprovalNonceStore` (evicts expired entries, caps at 10,000 entries) shared across `execute_command` and all named DB tools inside one MCP server instance. Replaying a consumed `nonce` fails closed with `code: 'approval_replayed'`.
  - **Complete Verb-to-Artifact Table (`B3` — every `confirm` verb has a concrete, server-derived artifact!):**

| Confirm Verb | `artifactKind` | Server-Derived `artifactHash` | Runtime Binding |
| --- | --- | --- | --- |
| `db migrate` / `db deploy` | `'planHash'` | `MigrationPort.plan(target).digest` (via `db plan --json --mode direct --read-only`) | Passed as `--expected-digest <planHash> --expected-target <physicalTarget>` -> `port.apply(plan, { expectedDigest })` |
| `db pull` (install) | `'stagedDiffHash'` | SHA-256 of `(destinationDir, destinationBaselineHash, sorted (relPath, inMemoryBytes))` | Re-hashed from exact in-memory staged bytes + destination baseline before atomic write |
| `db generate` | `'commandArgsHash'` | SHA-256 of `(physicalTarget, spaceId, schema.ts bytes, migrations.generated.ts bytes, argsDigest)` | Proves schema/migrations baseline + args did not drift since approval |
| `db add` / `db remove` | `'commandArgsHash'` | SHA-256 of `(appsettings.json baseline digest, argsDigest)` | Binds exact target name/engine + current config |
| `db seed` | `'commandArgsHash'` | SHA-256 of `(physicalTarget, seed.ts digest, argsDigest)` | Binds target (`--expected-target`) + seed script + args |
| `db resolve` | `'commandArgsHash'` | SHA-256 of `(physicalTarget, argsDigest)` | Binds `--applied` vs `--rolled-back` + migration ID + target |
| `db dto-emit` | `'commandArgsHash'` | SHA-256 of `(space schema.ts digests, argsDigest)` | Binds exact schema sources + args |
| `db adopt` | `'commandArgsHash'` | SHA-256 of `(physicalTarget, prisma schema digests, argsDigest)` | Binds Prisma inputs + target + args |
| `db sync` (non-`status`) | `'commandArgsHash'` | SHA-256 of `(physicalTarget, argsDigest)` | Binds exact `pull`/`push` action + target |
| `plugin db emit` (write) | `'commandArgsHash'` | SHA-256 of `(confined emission.ts digest, dialect, argsDigest)` | Binds confined `emission.ts` + dialect + args |

### D4 — CLI Control-Plane Support & Read-Only Credentials (`B2`, `B3`, `B5`, `B9`, `N6`)
- Extend `packages/cli` (Slice 2):
  1. **`db pull --stage-dir <path>`**: when `--stage-dir` is given, `runDrizzlePull` writes normalized pulled files ONLY under `<stageDir>` (never touching `database/<engine>/spaces/<spaceId>/pulled/`), and returns JSON `{ status, target, physicalTarget, spaceId, files }`.
  2. **`db migrate` & `db deploy` (`N6`: add `'deploy'` alias to `DRIZZLE_DIRECT_VERBS`)**: add `--expected-digest <digest>` and `--expected-target <fingerprint>`, verify sanitized `physicalTarget` matches `--expected-target` BEFORE connecting/applying, and call `port.apply(plan, { expectedDigest })`.
  3. **`db plan --json`**: include credential-free `physicalTarget` fingerprint (computed from the resolved `connectionUrl`), `plan` (`digest`, `baselineDigest`, `spaceIds`, `migrations`), and ordered pending SQL statements (`statements`) loaded from the workspace spaces.
  4. **`--read-only` flag on `db plan`, `db check`, `db status`, `db doctor`, `db pull`**:
     - Resolves connection URL from read-only env keys first (`ConnectionStrings__<target>__ReadOnly`, `<TARGET>_READONLY_URI`, `NETSCRIPT_DB_READONLY_URL`) before falling back to target URL when `RoleScoped` is false; if `RoleScoped` is true (or `--require-read-only` is set) and no read-only URL is configured, fails closed (`db.policy.denied`).
     - Opens read-only connection posture as defense-in-depth (PostgreSQL `default_transaction_read_only = on` / SQLite `readOnly: true` / MySQL `SET SESSION TRANSACTION READ ONLY`) so read-only inspection cannot mutate data.
  5. **High-capacity `SpawnCommandExecutor` (`B5`):** Add `cwd?: string`, `stripEnvKeys?: readonly string[]`, and pre-truncation sanitization; `WorkspaceDbControlPlane` uses `outputTailBytes: 1_048_576`, `cwd: realProjectRoot`, and forces `--mode direct --project-root <realProjectRoot>` (plus `--read-only` on inspection verbs) so receipts never truncate mid-JSON or collapse into Aspire `{ via: 'aspire', exitCode }`.
  6. **Accurate static workspace inspection (`B5`):** `WorkspaceDbControlPlane.inspectSpaces` & `exportDdl` statically read `appsettings.json` (credentials redacted) and `database/<engine>/spaces/<spaceId>/{schema.ts, migrations.generated.ts, snapshot.json, migrations/<id>/migration.sql}` — zero `meta/_journal.json` assumptions, zero dynamic `import()` of workspace files.

### D5 — Confined Staged `db_pull` with Paged Full Diffs & TOCTOU-Free Install (`B6`, `N7`)
- `packages/mcp/src/infrastructure/db/confined-pull-stager.ts`:
  - `stageId` validated strictly as single segment `/^[a-zA-Z0-9_-]{8,64}$/` (`N7`); `space` validated as `/^[a-z][a-z0-9_-]{0,63}$/`.
  - `stage`: creates `<realProjectRoot>/.netscript/scratch/db-pull/<stageId>/`, verifies `Deno.realPath` containment, runs `db pull --stage-dir <stageDir> --mode direct --read-only --json`, validates every returned file path (rejecting absolute paths, drive letters, backslashes, NUL/control bytes, `..`, symlink escapes), computes `destinationDir` (`database/<engine>/spaces/<space>`), computes `destinationBaselineHash` of existing files in `destinationDir`, computes `stagedDiffHash` over `(destinationDir, destinationBaselineHash, sorted (relPath, bytes))`, and returns cursor-paged full diff (`truncation: 'exempt', envelopeCheck: true`, 12 KiB pages with `cursor`/`nextCursor`, `totalBytes`, `stagedDiffHash`, `physicalTarget`, `environment`).
  - `install`: validates `stageId` and `destinationDir` (strictly confined inside `<realProjectRoot>/database/` via `Deno.realPath`), reads ALL staged files into an in-memory `Map<string, Uint8Array>`, computes `destinationBaselineHash` of current `destinationDir`, computes `stagedDiffHash` from those exact in-memory bytes + baseline, verifies `SignedCommandApproval` (including `physicalTarget`, `environment`, `argsDigest`, `stagedDiffHash`, `principal`, unexpired `expiresAt`, single-use `nonce`), writes those **exact in-memory bytes** atomically into `destinationDir` (closing TOCTOU), and removes the scratch stage directory.

### D6 — Layered Sanitization & Untrusted Data Envelopes (`B6`, `N8`)
- Separate three purpose-built functions in `packages/mcp/src/domain/db/db-sanitization.ts`:
  1. **`sanitizeDbDiagnostics(raw: string)`** (for `execute_command` output tails, Drizzle Kit errors, and diagnostic strings): scrubs connection URI credentials, query-param secrets, ADO.NET / KV secrets (`Password=...;`, `Pwd=...;`, `AccessToken=...;`), Bearer/JWT/`sk-`/`ghp_` tokens, and PostgreSQL `DETAIL: Key (...)=((...))` payloads **without** stripping quoted identifiers in CLI text.
  2. **`sanitizeReviewableArtifact(raw: string)`** (for `db_plan` SQL, `db_export_ddl` DDL, `db_pull` staged TypeScript/SQL diffs): runs `sanitizeDbDiagnostics` + strips C0/C1 control chars (preserving `\n`/`\t`), ANSI escapes, and Unicode BiDi overrides (`U+202A–202E`, `U+2066–2069`, `U+200E–200F`, `U+FEFF`), while **preserving** Drizzle TypeScript literals (`pgTable('orders', ...)`) and SQL defaults (`DEFAULT 'pending'`) so operators can review real diffs!
  3. **`sanitizeSqlForLabel(statement: string)`** (ONLY for legacy `db.statement` span labels in `analyze_db_bottlenecks`): runs `sanitizeDbDiagnostics`, scrubs single-quoted (`'...'`), MySQL double-quoted (`"..."` when used as string value after operators), dollar-quoted (`$$...$$`) literals, and numeric bind values after `=`, `<`, `>`, `<=`, `>=`, `!=`, `<>`, `BETWEEN`, `IN (...)`, `VALUES (...)`, `LIMIT`, `OFFSET` (`N8`), while preserving trivial `SELECT 1`.
  4. **`wrapUntrustedDbData(raw: string)`**: sanitizes via `sanitizeReviewableArtifact`, escapes any internal delimiter occurrences, and wraps in `<<<UNTRUSTED_DB_DATA>>>...<<<END_UNTRUSTED_DB_DATA>>>` with metadata `{ untrustedData: true, dataOrigin: 'database_metadata' }`.
  5. **Truncation-safe scrubbing (`B6`):** `SpawnCommandExecutor` (and `execute_command`) sanitizes collected bytes **before** tail truncation; whenever `truncated === true`, drops any partial leading token up to the first whitespace/newline boundary and prefixes `[truncated] `, preventing mid-URI splits from leaking secret fragments like `ENTINELPW@db.internal`.

### D7 — `analyze_db_bottlenecks` Upgrade (`B8`)
- **Exact 5-branch `dbLabel(span)` (1:1 with RFC 0019 §6.3 line 806 — NO 6th bare `db.operation.name` branch):**
  1. `netscript.kv.operation` (non-empty string)
  2. `${space ? `[${space}] ` : ''}${db.query.summary}` (non-empty `db.query.summary`, `space = netscript.db.space`)
  3. `${db.operation.name} ${db.collection.name}` (BOTH non-empty strings)
  4. `sanitizeSqlForLabel(db.statement)` (non-empty after sanitization)
  5. `span.name`
- **Truthful Metrics Ingestion (`DbMetricsSnapshotPort`) & Unit Conversion (`B8`):**
  - `packages/mcp/src/ports/db-metrics-snapshot-port.ts` ingests OTel meter samples matching `@netscript/database-drizzle/src/telemetry/metrics.ts:35-76`:
    - `db.client.connection.use_time` (`unit: 's'` → converted `* 1000` to milliseconds; `'ms'` kept as-is)
    - `db.client.connection.count`
    - `db.client.connection.pending_requests`
    - `netscript.db.cdc.lag_ms` (`unit: 'ms'`)
    - `netscript.db.batch.size`
    - plus optional `db.client.connection.wait_time` (`'s'` → `* 1000` ms) / `netscript.db.lock.wait_ms`.
  - In `analyze-db-bottlenecks-flow.ts`: query `metricsPort` (when injected) **before** early-returning on `snapshot.spans.length === 0`! Return `telemetryEmptyResult` ONLY when BOTH `spans.length === 0` AND no metric samples exist! When `metricsPort` is omitted (default Aspire `dashboard_only` path), `metrics` is omitted cleanly (zero fabricated zeros).
- **Drizzle-Native Remediation Detectors (`src/domain/db/db-bottleneck-remediation.ts`):**
  - **Fires on spans alone (default Aspire dashboard path):**
    - `n_plus_one_burst`: `>= 10` identical `SELECT` operations within one `traceId` → recommends `db.batch()` or RQB v2 `with:`.
    - `slow_rqb_fanout`: span with `p95DurationMs >= 100` whose `db.query.summary` / `span.name` indicates relational query fan-out (e.g. `db.query.*` / `rqb` / `with:` marker or optional `netscript.db.query_mode === 'rqb'`) → recommends Drizzle Query Builder (`db.select({ ... })`) with explicit projected columns.
    - `pool_exhaustion` (span signal): error spans with `error.type` in `{'db.connection.timeout', 'db.connection.unavailable'}` → recommends shorter transactions, moving external I/O outside `db.transaction()`, and reviewing `PoolSize`.
    - `lock_wait` (span signal): error spans with `error.type` in `{'db.tx.deadlock_detected', 'db.tx.serialization_failure'}` → recommends consistent lock ordering, `FOR UPDATE SKIP LOCKED` (PG/MySQL) or lease columns (SQLite/Turso), and shorter critical sections.
  - **Additional rules fired when `DbMetricsSnapshotPort` supplies metrics:**
    - `pool_exhaustion` (metric signal): `poolPendingMax > 0` or `poolWaitMsP95 >= 50` or `poolUseTimeMsP95 >= 500` (i.e. `use_time >= 0.5s`).
    - `lock_wait` (metric signal): `lockWaitMsMax >= 100`.
    - `cdc_wal_lag`: `cdcWalLagMsMax >= 1000` or `cdcWalLagMsP95 >= 500` → recommends `netscript db doctor`, checking PG logical replication slots, and inspecting `@netscript/plugin-streams` consumer lag.

### D8 — `guidance-concepts.ts` Drizzle Modernization (`N3`, `N4`)
- Replace the Prisma/Turso `application-database` rule in `packages/mcp/src/domain/docs/guidance-concepts.ts` with Drizzle-native concepts using explicit `{ heading, title }` route hints (`N3`) and Drizzle-focused aliases that do NOT collide with frozen `g09-q02` or Case 8 (`N4`):
  - `application-database`: aliases (`'drizzle space'`, `'database space'`, `'define db space'`, `'drizzle multi engine'`, `'drizzle target'`, `'drizzle turso'`, `'drizzle mysql'`, `'drizzle mssql'`, `'drizzle sqlite'`, `'drizzle migrations'`), `requiredAnyTerms: ['drizzle']`, `routeHints: [{ heading: 'spaces', title: '@netscript/database-drizzle' }, { heading: 'targets and transactions', title: '@netscript/database-drizzle-postgres' }, { heading: 'migrations', title: '@netscript/database-drizzle' }]`.
  - `database-realtime-rls`: aliases (`'row level security'`, `'rls policy'`, `'drizzle realtime'`, `'logical replication'`, `'postgres cdc'`, `'materialized view'`), `requiredAnyTerms: ['drizzle', 'postgres']`, `routeHints: [{ heading: 'row-level security', title: '@netscript/database-drizzle-postgres' }, { heading: 'realtime, cdc and materialized views', title: '@netscript/database-drizzle-postgres' }, { heading: 'extensions', title: '@netscript/database-drizzle-postgres' }]`.
- Update unit fixture Case 4 in `packages/mcp/tests/fixtures/guidance-evaluation.json` (leave frozen `packages/mcp/benchmarks/questions/` untouched) and run `deno task --cwd packages/mcp benchmark:docs` before & after to prove zero regression on `g09-q02` and all open benchmark questions (`N4`).

### D9 — `tool-contracts.ts` Hygiene, Docs Boundary Truthfulness & Debt Update (`N1`, `N9`)
- Extract docs/guidance schemas from `packages/mcp/src/domain/tool-contracts.ts` into `packages/mcp/src/domain/docs/docs-tool-contracts.ts` and place all 7 new DB tool schemas in `packages/mcp/src/domain/db/db-tool-contracts.ts` (shrinking `tool-contracts.ts` from 494 LOC → `< 300` LOC!).
- Update `.llm/harness/debt/arch-debt.md` (`N1`) to record resolution of the `tool-contracts.ts` F-1 growth in `mcp-tool-contracts-a8-1102` and document the bounded `+1` subfolder grouping (`src/domain/db/`, `src/infrastructure/db/`).
- Update `docs/site/ai/agent-tooling.md`, `docs/site/reference/mcp/index.md`, and `packages/mcp/README.md` for 35 tools, three-tier policy, and truthful data boundary (`N9`: noting `db_export_ddl` and `db_pull` return bounded, sanitized schema DDL and staged pull diffs, never arbitrary application source, env vars, credentials, or secrets).

## 2. Open-Decision Sweep

| Question | Disposition | Resolution |
| --- | --- | --- |
| How are approvals minted and kept secret from the agent? | **Resolved now (D3)** | Minted out-of-band by the outer operator/host using `NETSCRIPT_MCP_APPROVAL_SECRET` (or injected `approvalSecret`). `SpawnCommandExecutor` strips `NETSCRIPT_MCP_APPROVAL_SECRET` / `*_APPROVAL_SECRET` from child env; no MCP tool reads or echoes the secret. |
| How are replays and unpinned principals prevented? | **Resolved now (D3)** | `binding.principal` is mandatory and format-checked (and matched against `allowedPrincipals` when configured); `CommandApprovalNonceStore` (`MemoryApprovalNonceStore` default) consumes every `nonce` single-use so replays fail with `approval_replayed`. |
| What artifact does each of the 12 `confirm` verbs bind to? | **Resolved now (D3)** | Explicit 12-verb table: `db migrate`/`deploy` → `plan.digest` (`planHash`) enforced by CLI `--expected-digest`; `db pull` → `stagedDiffHash` (including `destinationDir` + `destinationBaselineHash`); all other `confirm` verbs → server-derived `commandArgsHash` over `(physicalTarget, input file digests, canonical argsDigest)`. |
| How do `db_pull`, `db_plan`, and `db_migrate` work against the real CLI? | **Resolved now (D4/D5)** | Slice 2 adds `--stage-dir`, `--expected-digest`, `--expected-target`, `--read-only`, `db deploy` alias, and `physicalTarget` + SQL statements in `db plan --json` directly in `packages/cli`; MCP invokes with `--mode direct`, `--project-root`, `cwd`, and 1 MiB output buffer. |
| How is full diff review reconciled with MCP truncation and SQL sanitization? | **Resolved now (D5/D6)** | `db_pull`, `db_export_ddl`, and `db_plan` use `truncation: 'exempt', envelopeCheck: true` with 12 KiB cursor pagination over the complete diff; `sanitizeReviewableArtifact` scrubs credentials/BiDi/control bytes while preserving Drizzle TS/SQL strings; `sanitizeSqlForLabel` applies only to legacy `db.statement` labels. |
| How does shared policy reach CLI / Aspire `<target>-cli` and read-only credentials? | **Resolved now (D2/D4)** | CLI enforces `DEFAULT_COMMAND_POLICY` when `NETSCRIPT_DB_GOVERNED_POLICY=1` (interactive human terminals retain TTY confirmation, recorded in `drift.md`); `--read-only` resolves read-only env URLs first (fail-closed when `RoleScoped` + missing) and sets read-only DB session posture. |

## 3. Ordered Commit Slices (5 Self-Contained Slices `< 30`)

### Slice 1 — Core Domain Contracts, Three-Tier Policy, Cryptographic Approvals, Sanitization & 35-Tool Registry
- **Files:**
  - `packages/mcp/src/domain/command-policy.ts`
  - `packages/mcp/src/domain/db/command-approval.ts` (new)
  - `packages/mcp/src/domain/db/db-sanitization.ts` (new)
  - `packages/mcp/src/domain/db/db-tool-contracts.ts` (new)
  - `packages/mcp/src/domain/docs/docs-tool-contracts.ts` (new)
  - `packages/mcp/src/domain/tool-types.ts`
  - `packages/mcp/src/domain/tool-contracts.ts`
  - `packages/mcp/src/application/tool-registry.ts` (updated with all 35 tool metadata/exemption entries so `Record<ToolName, ...>` compiles cleanly!)
  - `packages/mcp/src/ports/db-control-plane-port.ts` (new)
  - `packages/mcp/src/ports/db-metrics-snapshot-port.ts` (new)
- **Proves:** All 35 tool contracts compile with `tool-contracts.ts < 300 LOC`, three-tier `CommandPolicy` with strict Cliffy token grammar, HMAC-SHA256 approval binding + single-use nonce store, layered sanitizers, and zero `drizzle-kit` imports.
- **Gate (self-contained, passes at Slice 1):** `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/mcp --ext ts`

### Slice 2 — CLI Governed Control-Plane Support (`--stage-dir`, `--expected-digest`, `--expected-target`, `--read-only`, `db deploy` Alias)
- **Files:**
  - `packages/cli/src/public/features/db/operations/db-operation-command.ts` (add `'deploy'` alias to `DRIZZLE_DIRECT_VERBS` mapping to `'migrate'`, add `--expected-digest`/`--expected-target` for `deploy`/`seed` and `--read-only` for `status` on shared `DbOperationCommand`, plus `NETSCRIPT_DB_GOVERNED_POLICY=1` enforcement)
  - `packages/cli/src/public/features/db/migrate/migrate-db-command.ts` (add `--expected-digest`, `--expected-target`)
  - `packages/cli/src/public/features/db/operations/drizzle-verb-commands.ts` (add `--stage-dir` on `pull`, `--read-only` on `plan`/`check`/`doctor`/`pull`)
  - `packages/cli/src/public/features/db/operations/drizzle-cli-runtime.ts` (wire `expectedDigest`, `expectedTarget`, `stageDir`, `readOnly`, governed-policy check)
  - `packages/cli/src/kernel/application/database/run-drizzle-db-operation.ts` (forward new options & fail-closed checks)
  - `packages/cli/src/kernel/adapters/database/drizzle/control-plane-adapter.ts` (`physicalTarget` fingerprint, `--read-only` URL/session resolution, `port.apply(plan, { expectedDigest })`, `plan` SQL statements, `pull` `--stage-dir` confinement)
  - `packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts` (extend parity test across all 3 tiers + W8 verb table)
- **Proves:** CLI can stage `db pull` without writing workspace files, enforce approved `plan.digest` + `physicalTarget` on `db migrate`/`db deploy`, return credential-free `physicalTarget` + SQL statements in `db plan --json`, honor `--read-only` credentials/session, and match all 3 `DEFAULT_COMMAND_POLICY` tiers against the live CLI tree.
- **Gate (self-contained, passes at Slice 2):** `deno test --allow-all --unstable-kv packages/cli/tests/drizzle-w6-cli_test.ts packages/cli/tests/drizzle-w7-cli_test.ts packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts` and `deno task quality:cli`

### Slice 3 — Unified Policy Boundary, Confined `db_pull` Stager, Named DB Flows, Both MCP Hosts & Adversarial Policy Suite
- **Files:**
  - `packages/mcp/src/application/db/db-policy-boundary.ts` (new)
  - `packages/mcp/src/application/db/db-read-flows.ts` (new)
  - `packages/mcp/src/application/db/db-mutate-flows.ts` (new)
  - `packages/mcp/src/application/db/db-flows.ts` (new)
  - `packages/mcp/src/application/flows/execute-command-flow.ts`
  - `packages/mcp/src/infrastructure/spawn-command-executor.ts` (`cwd`, `stripEnvKeys`, pre-truncation sanitization + dropped partial leading token)
  - `packages/mcp/src/infrastructure/db/confined-pull-stager.ts` (new)
  - `packages/mcp/src/infrastructure/db/workspace-db-control-plane.ts` (new)
  - `packages/mcp/mod.ts`
  - `packages/mcp/cli.ts`
  - `packages/cli/src/public/features/agent/mcp/run-agent-mcp.ts` (wire identical policy, approval verifier, nonce store, and `DbControlPlanePort` into CLI-hosted MCP)
  - `packages/mcp/tests/db-command-policy_test.ts` (new — W8 required gate)
  - `packages/mcp/tests/command_flows_test.ts` (updated for three-tier `DEFAULT_COMMAND_POLICY`)
  - `packages/cli/src/public/features/agent/mcp/cli-mcp-adapters_test.ts` (add parity assertions verifying CLI-hosted MCP enforces identical W8 policy/approval boundary)
- **Proves:** Identical `allow`/`confirm`/`deny` enforcement across `execute_command`, all 7 new named DB tools, standalone MCP, and CLI-hosted MCP; all `B1`–`B6` bypasses, flag-smuggling, `--url`/`--emission`/`--project-root` escapes, nonce replays, approval mismatches, mid-URI truncation leaks, TOCTOU tampering, and prompt-injection payloads fail closed.
- **Gate (self-contained, passes at Slice 3):** `deno test --allow-all --unstable-kv packages/mcp/tests/db-command-policy_test.ts packages/mcp/tests/command_flows_test.ts packages/mcp/tests/command_adapters_test.ts packages/cli/src/public/features/agent/mcp/`

### Slice 4 — `analyze_db_bottlenecks` Upgrade, `guidance-concepts.ts` Drizzle Modernization & Bottlenecks Suite
- **Files:**
  - `packages/mcp/src/domain/db/db-bottleneck-remediation.ts` (new)
  - `packages/mcp/src/domain/telemetry/telemetry-summaries.ts`
  - `packages/mcp/src/domain/telemetry/telemetry-analysis-schemas.ts`
  - `packages/mcp/src/application/telemetry-aggregation.ts`
  - `packages/mcp/src/application/flows/analyze-db-bottlenecks-flow.ts`
  - `packages/mcp/src/domain/docs/guidance-concepts.ts`
  - `packages/mcp/tests/fixtures/guidance-evaluation.json`
  - `packages/mcp/tests/db-bottlenecks_test.ts` (new — W8 required gate)
- **Proves:** Exact 5-branch RFC 0019 §6.3 `dbLabel` precedence, distinct grouping across queries/spaces, MySQL/operator SQL label sanitization preserving `SELECT 1`, metrics ingestion (`DbMetricsSnapshotPort`) with `'s' -> ms` conversion working even when spans are empty without fabricating zeros, all 5 Drizzle remediation rules (distinguishing spans-only vs metrics-backed rules), and Drizzle guidance routing without regressing `g09-q02` or Case 8.
- **Gate (self-contained, passes at Slice 4):** `deno test --allow-all --unstable-kv packages/mcp/tests/db-bottlenecks_test.ts packages/mcp/tests/telemetry-aggregation_test.ts packages/mcp/tests/telemetry-flows_test.ts packages/mcp/tests/guidance-evaluation_test.ts packages/mcp/tests/guidance-retrieval_test.ts` and `deno task --cwd packages/mcp benchmark:docs`

### Slice 5 — Count Tests, Docs, Debt Registry, Generated Carriers & Full Gate Sweep
- **Files:**
  - `packages/mcp/tests/registry_test.ts` (28 → 35 tools)
  - `packages/mcp/tests/guidance-contract_test.ts` (28 → 35 tools)
  - `packages/mcp/tests/stdio_test.ts` (28 → 35 tools)
  - `packages/mcp/README.md`
  - `docs/site/reference/mcp/index.md`
  - `docs/site/ai/agent-tooling.md`
  - `.llm/harness/debt/arch-debt.md`
  - `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`
  - `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`
  - `packages/mcp/src/publish-assets.generated.ts`
  - `.llm/runs/rfc-0019-w8/worklog.md` & `drift.md`
- **Proves:** Full 35-tool docs/test parity, truthful data boundary, updated arch-debt entry, `docs:copy`, `docs:exports-drift`, `doc:lint --root packages/mcp`, all generated carrier checks, `quality:gate`, `quality:cli`, and `publish:dry-run`.
- **Gate (full W8 verification):** Section 5 below.

## 4. Risk Register

| Risk | Likelihood | Impact | Mitigation |
| --- | :---: | :---: | --- |
| Cliffy option smuggling downgrading `confirm` writes to `allow` (`plugin db emit -- --verify`, `--plugin --verify`, `db sync --db status`, `db sync -- status`) | High | Critical | Strict per-rule `CommandPolicyArgMatcher` rejecting `--`, consuming known value options in pairs, requiring `status` at index 0, failing unrecognized tokens to `confirm`, and testing every row explicitly. |
| Raw args overriding approved target/action (`--url`, `--project-root`, `--emission`, `db remove a` vs `b`) | High | Critical | Refuse `--url` unconditionally on MCP DB calls, confine `--project-root`/`--plugin`/`--emission` inside `projectRoot`, bind `argsDigest` + server-resolved `physicalTarget`, and verify `--expected-target` + `--expected-digest` in the connecting CLI process. |
| Approval replay or secret leakage to child processes | Medium | Critical | Mandatory `principal` + optional `allowedPrincipals`, single-use `CommandApprovalNonceStore`, and `SpawnCommandExecutor` stripping `NETSCRIPT_MCP_APPROVAL_SECRET` / `*_APPROVAL_SECRET` via `clearEnv: true`. |
| Truncation breaking JSON receipts or exposing partial URI credentials | High | High | Use 1 MiB executor for `WorkspaceDbControlPlane`, sanitize before tail slicing, and drop partial leading token when truncated. |
| Sanitization corrupting Drizzle TS/SQL diff review or generic 2,000-char cap truncating diffs | High | High | Separate `sanitizeReviewableArtifact` (preserves TS/SQL literals) from `sanitizeSqlForLabel`; exempt `db_pull`/`db_export_ddl`/`db_plan` with 12 KiB cursor pagination over full diff. |
| `db_pull` TOCTOU or symlink escape | Medium | Critical | Validate `stageId` & `space` as strict single segments, verify `Deno.realPath` containment inside scratch and `database/`, hash in-memory `Uint8Array` bytes + `destinationBaselineHash`, and write those exact in-memory bytes. |
| `guidance-concepts.ts` breaking frozen `g09-q02` or Case 8 | Medium | Medium | Use Drizzle-specific aliases (no bare `'second database'`), explicit `{ heading, title }` route hints, and verify `benchmark:docs` before & after. |
| Legacy Prisma default scaffolds losing MCP auto-allow before W9 | Certain | Low | Explicit breaking-change migration note in PR body, `README.md`, and `drift.md`. |

## 5. Gate Set Selected (Archetype 2 + Archetype 6 CLI Slice + `SCOPE-docs.md`)

- **Fitness Gates (`archetype-gate-matrix.md` Arch 2 & Arch 6):** F-1..F-12, F-14..F-19, F-21 (`F-13`: `n/a`).
- **W8 Required Acceptance Gates (`#2798` & RFC 0019 W8):**
  - `deno test --allow-all --unstable-kv packages/mcp/tests/db-command-policy_test.ts packages/mcp/tests/db-bottlenecks_test.ts`
  - `deno task doc:lint --root packages/mcp`
- **Scoped Package, CLI, Benchmark & Repo Gates:**
  - `deno test --allow-all --unstable-kv packages/mcp/tests/ packages/cli/src/public/features/agent/mcp/ packages/cli/tests/drizzle-w6-cli_test.ts packages/cli/tests/drizzle-w7-cli_test.ts`
  - `deno task --cwd packages/mcp benchmark:docs`
  - `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/mcp --ext ts`
  - `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/mcp --ext ts`
  - `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/mcp --ext ts`
  - `deno task quality:gate` & `deno task quality:cli`
  - `deno task docs:copy packages/mcp/README.md docs/site/reference/mcp/index.md docs/site/ai/agent-tooling.md`
  - `deno task docs:exports-drift`
  - `deno task check:mcp-export-corpus && deno task check:agent-docs-prose && deno task check:publish-assets`
  - `deno task --cwd packages/mcp publish:dry-run` (and workspace `deno task publish:dry-run`)
  - Release-gate class (`scaffold.runtime` / `e2e-cli-prod`): `n/a` locally (no scaffold templates or Aspire helpers modified; hosted CI `ci:full` runs the full E2E matrix including `agent-mcp-stdio_test.ts`).

## 6. JSR Readiness Rubric (`jsr-audit`)

Applied to `@netscript/mcp` across all 4 entrypoints (`./mod.ts`, `./cli.ts`, `./docs.ts`, `./openapi-projection.ts`):
- **Metadata:** `@netscript/mcp@0.0.12`, 4 entrypoints, description 92 chars (`<= 250`).
- **No slow types:** Every new export carries explicit TypeScript type annotations (`isolatedDeclarations`-safe).
- **Zero `private-type-ref` & complete JSDoc:** Every referenced type (`CommandPolicyTier`, `CommandPolicyArgMatcher`, `CommandApprovalBinding`, `SignedCommandApproval`, `ApprovalVerificationResult`, `CommandApprovalNonceStore`, `MemoryApprovalNonceStore`, `UntrustedDbText`, `DbControlPlanePort`, `DbMetricsSnapshotPort`, `DbRuntimeMetricSample`, `DbRuntimeMetricsSummary`, `DbBottleneckRecommendation`, etc.) exported publicly from `mod.ts` (and re-exported by `cli.ts`) with full JSDoc.
- **Clean file list & ESM-only:** Zero new dependencies, zero `drizzle-kit`/`drizzle-orm`, zero `with { type: 'text'|'json' }` in published source, zero top-level `fromFileUrl`, zero self-referential `@netscript/mcp/*` imports.

## 7. Deferred Scope (Explicit)

- **W9 (`#2799`):** Prisma decommissioning outside `@netscript/mcp`, switching default scaffolds from Prisma to Drizzle (`generate-appsettings.ts:360`, provisioning dedicated read-only Aspire credentials for default scaffolds), AP-17 closure, doctrine row move.
- **W10 (`#2800`):** Full `docs/site/` Prisma-to-Drizzle corpus rewrite (67 files / 437 lines), consumer skills dogfooding, guarded runtime 5-run benchmark vs W0 baseline, release canary pair.
- **`#3075`:** Finance starter on Drizzle v1.
- **Aspire Dashboard Native Metrics HTTP Endpoint:** Aspire's supported dashboard API exposes `nativeMetrics: 'dashboard_only'`; W8 provides `DbMetricsSnapshotPort` for OTel/sidecar ingestion and fires all spans-only bottleneck rules out of the box without altering Aspire's external API.
- **Interactive Human Terminal TTY Approvals:** Human interactive CLI runs outside `NETSCRIPT_DB_GOVERNED_POLICY=1` keep TTY confirmation prompts (exit code `3`) rather than requiring HMAC signatures; governed/MCP/CI execution enforces `DEFAULT_COMMAND_POLICY` + cryptographic approvals identically across standalone MCP, CLI-hosted MCP, and governed CLI dispatch (see `drift.md`).
