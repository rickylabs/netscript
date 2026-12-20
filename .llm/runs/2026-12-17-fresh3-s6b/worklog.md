# RFC 0017 · S6b (`#2812`, Closes `#2444`) — `netscript ui:migrate preact11` & `fresh3`

- **Issues:** `#2812` (`Closes #2444`), Part of `#2803`.
- **Base:** `origin/next` (`df9f23905fa194410bd6d2b7e8aa6fb5a7c9958f`).
- **Branch:** `feat/fresh3-s6b-migrate`.

## Implementation Summary

- Added pure in-memory AST/lexical codemods under `packages/cli/src/public/features/ui/migrate/codemods/` (12 files, `<= 12` cap):
  - **`preact11`:** rewrites `JSX.<DomAttributes>` to `'preact'` type imports, adds explicit initializers to zero-arg `useRef<T>()` (`null` for DOM element refs so `ref={...}` stays assignable in Preact 11, `undefined` for non-element refs), wraps `<a role='listitem'>` in `<div role='listitem'>` (moving `key`, blocking with actionable manual diagnostics on computed roles or spread props), and raises `preact`, `@preact/signals`, and `preact-render-to-string` pins in app and workspace manifests.
  - **`fresh3`:** migrates app/workspace `deno.json` (`_fresh/` -> `.output/`, `start` -> `deno run -A --unstable-no-legacy-abort .output/server/index.mjs`, drops `fresh`/`@fresh/*` and `fresh` lint tag, updates `.gitignore`, updates `.netscript/verify-dependency-closure.ts`), merges `@fresh/plugin-vite` `fresh()` into `createNetScriptVitePlugin()` in `vite.config.ts`, rewrites `createDefine`, `Partial`, `Head`, `PageProps`, `Middleware`, `HttpError`, inlines `IS_BROWSER` (`typeof document !== 'undefined'`), renames route `export const handler` -> `handlers` (while preserving `routes/_middleware.ts` `handler`), and blocks with manual diagnostics on unsupported Fresh 2 constructs (`_404`/`_500`/`_error`, `App`, `page()`, etc.).
- Added `MigrateUiAppUseCase` + shared `commitChangesTransactionally` (preflight + recheck + full rollback on mid-write failure) in `migrate-ui-variants-use-case.ts` and wired `preact11` and `fresh3` subcommands into `migrate-ui-command.ts` (preserving `ui:migrate variants` unchanged and keeping `migrate/` at 12 immediate children).
- Added checked-in customized Fresh 2 / Preact 10 fixture (`packages/cli/tests/fixtures/fresh2-app/*.fixture`, outside `src/` so excluded from `@netscript/cli` JSR publish and root `run-deno-check.ts`).

## Recorded Drift vs RFC 0017 §4.3

- `HttpError` is rewritten to `'@netscript/fresh-runtime/errors'` rather than `'@netscript/fresh/error'`, because `@netscript/fresh/error` exports display/classification helpers only and the throwable `HttpError` class lives in `@netscript/fresh-runtime/errors`.

## Red-to-Green Controls & Validation

- **Red control 1:** Unmigrated Fresh 2 fixture fails `deno check --no-lock --cached-only routes/index.tsx` before codemod.
- **Red control 2:** Acceptance `deno check` caught `useRef<HTMLButtonElement>(undefined)` failing `Ref<HTMLButtonElement>` assignability in Preact 11 -> refined `rewriteUseRef` to emit `null` for DOM element type arguments and `undefined` for non-element value refs.
- **Red control 3:** Fault-injected `FileSystemPort.writeFile` failure on write #2 rolls back write #1 byte-for-byte.
- **Executed:**
  - `packages/cli/src/public/features/ui/migrate/tests/` (`17/17` passed: variants + preflight + preact11/fresh3 unit, diagnostics, rollback, CLI wiring).
  - `packages/cli/tests/ui-migrate-fresh3_test.ts`: `--dry-run` (0 writes) -> apply -> repeat apply (`0` changed files) -> `deno install` -> `deno check --unstable-kv --frozen` -> `vite build` -> standalone `.output/server/index.mjs` HTTP 200 SSR + custom middleware header + `HttpError` 404 + real Chromium interactive hydration (`Count: 5` -> `Count: 7`, 0 console/page errors).
  - `deno task --cwd packages/cli check`, `deno fmt --check`, `deno lint`, `deno task --cwd packages/cli publish:dry-run`, `deno task arch:check`.
