# RFC 0019 W5 Drift Log

- **Run:** `rfc-0019-w5` (`#2795`, `#3057`, Part of `#2789`)
- **Branch:** `feat/drizzle-w5-plugins`

## Recorded Intentional Divergences & Transitional Compatibility

1. **Transitional Prisma compatibility retained until W9 (`#2799`) to keep `next` 100% green at every PR:**
   - `@netscript/auth-better-auth`: `createNetscriptBetterAuth` supports the canonical RFC 0019 Drizzle `{ space, extensionSpaces?, dialect? }` signature alongside the transitional `{ prisma, provider }` overload so existing starters (`packages/cli/src/kernel/assets/starters/shared/service/adapters/sign-in.ts.template`) and existing unit tests stay green until W6/W9 migrate and remove Prisma.
   - `@netscript/plugin-sagas-core`: `DurableSagaStoreBackend` expands to `'kv' | 'database' | 'prisma'` and `SagaProjectionBackend` expands to `'kv' | 'database' | 'prisma' | 'none'` (rather than deleting `'prisma'` in W5) so existing `plugins/sagas/tests/runtime/saga-canonical-backend_test.ts` and `command-postgres` Prisma conformance tests remain green until W9 removes Prisma and makes `'prisma'` fail closed with `nextAction`.
   - `@netscript/plugin`: `DatabaseSpaceContribution` (`databaseSpaces`) and `InstallSpec.databaseSpaceId` are added alongside legacy `databaseSchemas`, `migrations`, and `prismaContract`; legacy Prisma manifest properties leave the shipped surface in W9 per RFC 0019 §5.
2. **Evaluator Model Quota Exception (Inherited from W3/W4):**
   - Non-Google evaluator providers (Claude/Anthropic API, Copilot monthly quota, Antigravity third-party quota) remain exhausted in this environment. Independent read-only PLAN-EVAL and IMPL-EVAL passes are dispatched as fresh separate-session `delegate_task` runs on `antigravity` / `gemini-helium` (`thought_level: "high"`), preserving full evaluator isolation while transparently recording the model-family exception.
3. **Emit-Space Wrapper Documentation Seam & JSON Wire Projection:**
   - W2's `emitSpace(...)` generates deterministic `dto.ts`, `migrations.generated.ts`, and `space.generated.ts` without JSDoc comments, and `emit-dto.ts` intentionally supports structured wire field kinds (`string | boolean | integer | uuid | timestamp | date | decimal | enum | object | array`) without an untyped `json`/`unknown` kind.
   - To keep W2 unmodified while satisfying both `verifyEmission(...)` byte-identity and `deno doc --lint` (`totalMissingJSDoc: 0`, enforced by `plugins/workers/tests/public/type-refs_test.ts` and F-7): (a) each plugin's `schema.ts` stores native PG `jsonb` columns while `emitSpace` models the structured wire DTO projection using W2's closed `WireField` kinds, and (b) `database/postgres/mod.ts` keeps the three emitted files verbatim and re-exports explicitly typed, JSDoc-documented public bindings.
