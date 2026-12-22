# RFC 0019 W5 Drift Log

- **Run:** `rfc-0019-w5` (`#2795`, `#3057`, Part of `#2789`)
- **Branch:** `feat/drizzle-w5-plugins`

## Recorded Intentional Divergences & Transitional Compatibility

1. **Transitional Prisma compatibility retained until W9 (`#2799`) to keep `next` 100% green at every PR:**
   - `@netscript/auth-better-auth`: `createNetscriptBetterAuth` supports the canonical RFC 0019 Drizzle `{ space, extensionSpaces?, dialect? }` signature alongside the transitional `{ prisma, provider }` overload so existing starters (`packages/cli/src/kernel/assets/starters/shared/service/adapters/sign-in.ts.template`) and existing unit tests stay green until W6/W9 migrate and remove Prisma.
   - `@netscript/plugin-sagas-core`: `DurableSagaStoreBackend` expands to `'kv' | 'database' | 'prisma'` and `SagaProjectionBackend` expands to `'kv' | 'database' | 'prisma' | 'none'` (rather than deleting `'prisma'` in W5) so existing `plugins/sagas/tests/runtime/saga-canonical-backend_test.ts` and `command-postgres` Prisma conformance tests remain green until W9 removes Prisma and makes `'prisma'` fail closed with `nextAction`.
   - `@netscript/plugin`: `DatabaseSpaceContribution` (`databaseSpaces`) and `InstallSpec.databaseSpaceId` are added alongside legacy `databaseSchemas`, `migrations`, and `prismaContract`; legacy Prisma manifest properties leave the shipped surface in W9 per RFC 0019 §5.
2. **Evaluator Routing:**
   - PLAN-EVAL Pass 1 and Pass 2 ran on independent read-only `antigravity` / `gemini-helium` (`thought_level: "high"`) sessions while non-Google quotas were exhausted.
   - Final PR `IMPL-EVAL` Pass 1 ran on `claudeAgent` default (`claude-opus-5-6`, `effort: "xhigh"`; `claude-fable-5-3` returned `model_unavailable` at dispatch time, so omitting `model` tracked the provider default as directed). Pass 2 re-audit runs on independent read-only `antigravity` / `gemini-helium` (`thought_level: "high"`).
3. **W2 `emitSpace` Formatting Header (`packages/database-drizzle/src/control-plane/emit.ts`):**
   - `emitSpace(...)` generates deterministic compact single-line TypeScript files (`dto.ts`, `migrations.generated.ts`, `space.generated.ts`) whose double-quoted single-line layout conflicted with repo-wide `deno fmt --check` when committed into plugin packages.
   - Rather than adding brittle `fmt.exclude` globs across every plugin `deno.json`, `emitSpace(...)` now prepends `// deno-fmt-ignore-file\n` to its three emitted files, keeping both `verifyEmission(...)` byte-identity and `deno fmt --check` 100% green (`packages/database-drizzle/tests/{emit_test,declarations_test}.ts` verified).
4. **Emit-Space Wrapper Documentation Seam, Internal `emission.ts`, & File Splits (`< 500` LOC):**
   - W2's `emit-dto.ts` models structured wire field kinds (`string | boolean | integer | uuid | timestamp | date | decimal | enum | object | array`) without an untyped `json`/`unknown` kind. Each plugin's `schema.ts` stores native PG 18 `jsonb` columns while `emitSpace` models the structured wire DTO projection.
   - Each plugin's `database/postgres/emission.ts` stays internal (verified by `database-postgres_test.ts` via `verifyEmission`) rather than being re-exported as `ns*SpaceEmission` from `database/postgres/mod.ts`, avoiding leaking `@netscript/database-drizzle/control-plane` into runtime plugin barrels while keeping every barrel strictly `<= 20` named exports with `0` standalone `deno doc --lint` errors (`ns_auth`: 18, `ns_sagas`: 20, `ns_workers`: 18, `ns_triggers`: 20).
   - Every newly introduced or touched source file stays strictly `< 500` LOC (Doctrine F-1):
     - `packages/auth-better-auth/src/`: `better-auth.ts` (447 LOC), `drizzle-bridge.ts` (337 LOC).
     - `packages/database-drizzle-postgres/src/application/`: `database.ts` (403 LOC), `transaction.ts` (305 LOC).
     - `packages/service/src/diagnostics/`: `database-connectivity.ts` (486 LOC).
     - `plugins/sagas/database/postgres/`: `codec.ts` (99 LOC), `projection.ts` (208 LOC), `store.ts` (462 LOC); `plugins/sagas/services/src/`: `drizzle-database-client.ts` (182 LOC), `instance-query.ts` (96 LOC), `routers/v1-handlers.ts` (319 LOC).
     - `plugins/workers/database/postgres/`: `mod.ts` (158 LOC), `store.ts` (235 LOC), `idempotency-store.ts` (411 LOC), `idempotency-settlement.ts` (270 LOC), `realtime-handler.ts` (89 LOC).
     - `plugins/triggers/database/postgres/`: `mod.ts` (191 LOC), `store.ts` (398 LOC), `realtime-handler.ts` (132 LOC).
5. **Single-Dialect `DatabaseSpaceContribution` Shape in W5 (Multi-Dialect Deferred to W7 `#2797`):**
   - RFC 0019 §5 sketches a future multi-dialect plugin contribution shape (`engines` / `dialectModules`). In W5, PostgreSQL 18 is the only shipped Drizzle engine (`@netscript/database-drizzle-postgres`), so `DatabaseSpaceContribution` exposes `{ id, dialect, module, export, requires?, when? }` for PostgreSQL 18 first-party spaces (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`). Multi-dialect `engines` / `dialectModules` expansion and cross-dialect plugin promotion are explicitly deferred to W7 (`#2797`).
6. **Doctrine Checker False Positive Fix (`.llm/tools/fitness/check-doctrine.ts:665`):**
   - `AS7/F-AUTH-CAST` exempted `export { Foo as Bar }` re-export renames but missed TypeScript's `export type { Foo as Bar }` re-export syntax emitted by `emitSpace` in `plugins/auth/database/postgres/space.generated.ts`. Updated line 665 to `export\s+(?:type\s+)?\{` without weakening any runtime type-assertion checks (`packages/auth-better-auth/src/drizzle-bridge.ts` was also refactored to zero `as` casts).
7. **Plan-Gate Pass 2 Errata Honored:**
   - Auth reference doc updated at `docs/site/reference/plugin-auth/index.md` (not `docs/site/reference/auth/index.md`).
   - `withDatabase(db, healthCheckDb?, healthCheckOptions?)` preserved its 3-argument signature.
   - Async-iterator `dbExecutionContext` detachment enforced unconditionally even when `lifecycle`/`ownedScope` is absent.
   - Standalone `deno doc --lint` verified directly on all four individual `plugins/{auth,sagas,workers,triggers}/database/postgres/mod.ts` entrypoints (`0` errors, guarded by an automated test in `packages/service/tests/drizzle-postgres-plugins_test.ts`).
