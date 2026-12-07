# Drift Log — feat-frontend-contrib-s17--app-target (#939)

Append-only record of intentional divergences, scope boundaries, and discoveries relative to the design docs and issue text.

## D-01 — Resource name `chat-route` vs draft example `chat-page`
- **Severity:** minor
- **What:** `.llm/runs/plan-frontend-contrib--seed/design/examples/ai.md:67` informally mentions `plugin resource add ai chat-page --app .`, whereas the actual shipped AI scaffolder in `plugins/ai/src/adapter/resources/chat-route/chat-route.ts:22` and issue `#939`'s acceptance box name it `chat-route`.
- **Decision:** Keep the canonical resource name `chat-route` so the existing scaffolder name, install starter, and `plugin resource add ai chat-route --app <target>` share one identifier with zero alias drift.

## D-02 — Out-of-scope parallel & follow-on items
- **Severity:** minor (scope boundary)
- **What:** Explicitly excluded from `#939`: doctor checks (`#937`/`#1476`), host runtime (`#931`), new contribution kinds (`#2751`), `#2872` follow-ups, and template `router.ts` auto-merge (`#932`/`#941`).
- **Decision:** Keep `#939` strictly on the `AppTarget` scaffolder seam, provenance/drift semantics, S-13 procedure enforcement, containment, `plugin resource add --app`, `plugin update` drift reporting, and the `plugins/ai` `chat-route` migration.

## D-03 — `normalizePluginItemArgs` collision with `plugin resource add`
- **Severity:** minor
- **What:** `packages/cli/src/public/composition/run-public-cli.ts:41-44` rewrote any 4+ arg sequence matching `plugin <x> add <y>` into `plugin item-add <x> <y>`, which would intercept `plugin resource add <plugin> <resource>`.
- **Decision:** Guard `normalizePluginItemArgs` so built-in `plugin` subcommands (including `resource`) pass through untouched to Cliffy's command tree.

## D-04 — Preserving headless `ai/routes/chat.tsx` fallback when `AppTarget` is omitted
- **Severity:** minor
- **What:** Existing tests (`plugins/ai/src/adapter/resources/resources.test.ts` and `packages/cli/src/local/features/plugins/install/install-local-plugin_test.ts`) invoke AI install without an `AppTarget` and assert `./ai/routes/chat.tsx` is emitted and type-checks.
- **Decision:** `chatRouteScaffolder.emit(input, context)` targets `<target.app>/...` (or root for `.`) whenever `context?.target` is provided, and retains `ai/...` when `context?.target` is absent. Both callers emit the exact same 4-file multi-artifact set (`routes/chat.tsx`, `islands/ChatIsland.tsx`, `routes/api/ai/chat-stream.ts`, `components/ui/chat-markdown.tsx`) with identical `@netscript-starter` provenance headers so their outputs are byte-identical.

## D-05 — Self-contained `components/ui/chat-markdown.tsx` in the `chat-route` starter
- **Severity:** minor
- **What:** `@netscript/fresh-ui` does not export a runtime `Markdown` component (`markdown` is a copy-based registry item that merges 9 npm packages into `deno.json` and is already copied into `ai/components/ui/markdown.tsx` by `plugin install ai`). Emitting `components/ui/markdown.tsx` from `chatRouteScaffolder` would collide with `installUiRegistryItems(..., { overwrite: true })` during `plugin install ai --force` and break byte-identity across callers.
- **Decision:** Emit a self-contained, XSS-safe, Preact-only `components/ui/chat-markdown.tsx` as part of the `chat-route` multi-artifact starter so both `apps/web` and `ai` type-check, lint, and format cleanly with zero extra npm dependencies and zero collision with `netscript ui add markdown` (documented as an optional swap inside the starter).

## D-06 — Removal of duplicate `stream-proxy` resource (`ai/routes/chat-stream.ts`)
- **Severity:** minor
- **What:** Round 3 removed the redundant `stream-proxy` scaffolder/resource (`plugins/ai/src/adapter/resources/stream-proxy/`) so `chat-route` (`routes/api/ai/chat-stream.ts`) is the single canonical in-process AI chat stream endpoint.
- **Compatibility & Impact:**
  - The old `stream-proxy` resource shipped in `0.0.10`, emitted `ai/routes/chat-stream.ts`, and was **never mounted** by the Fresh app or starter UI (`ChatIsland` posts to `/api/ai/chat-stream`).
  - It was **not part of `@netscript/plugin-ai`'s public API** (`src/public/mod.ts` or documented `exports` surface; only an internal adapter starter resource).
  - Existing projects that already contain a legacy `ai/routes/chat-stream.ts` are unaffected on upgrade: `netscript plugin update` only inspects and updates currently emitted artifacts, so any pre-existing `ai/routes/chat-stream.ts` **survives `plugin update` byte-identical** and is never deleted or overwritten.
- **Decision:** Keep the removal in `#2877` so `plugin install ai` and `plugin resource add ai chat-route --app <target>` emit a single canonical stream route with zero competing handler files.
