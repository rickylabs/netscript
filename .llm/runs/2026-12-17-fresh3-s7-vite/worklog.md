# RFC 0017 · S7 Part B (`@netscript/fresh/vite` RFC 0010 seam)

- **Issue:** Part of `#2813` (paired with Spike Lane S7 Part A PR `#3019`).
- **Base:** `origin/next` (`df9f23905fa194410bd6d2b7e8aa6fb5a7c9958f`).
- **Branch:** `feat/fresh3-s7-vite-seam`.

## Findings & Red-to-Green Controls

1. **Alias specificity shadowing in Vite config (`packages/fresh/src/application/vite/vite.ts`):**
   - **Red:** Passing a broader alias (`@app`) before a more specific virtual plugin route alias (`@app/routes/plugins/jobs`) caused Vite's first-match `resolve.alias` pass to rewrite the plugin route under `@app` before reaching the plugin target.
   - **Fix:** Sort `aliasEntries` longest-`find`-first once during plugin creation so both `config.resolve.alias` and `resolveAliasImport` evaluate specific entries first (`vite.ts` stays at 495 lines, `<= 500`).
2. **`@preact/signals-core` host-plugin split (`packages/fresh/src/application/vite/signals-resolution.ts`):**
   - **Red:** A plugin checkout carrying its own installed `node_modules/@preact/signals-core` resolved to a second module instance (`data-ssr-shared="false"`), breaking reactive host-to-plugin signal propagation.
   - **Fix:** Added `signals-resolution.ts` (64 lines), resolving both `@preact/signals` and `@preact/signals-core` against the application's installed Deno scope (`deno eval --frozen --cached-only` from `appRoot`) while preserving self-imports and standalone fallback.
3. **CSS cascade layering (`@layer ns-plugins, ns-app;`):**
   - Verified in Chromium across both import orders (`host stylesheet first` and `plugin stylesheet first`) that `@layer ns-app` overrides `@layer ns-plugins` (`rgb(22, 163, 74)`), while uncontested `@layer ns-plugins` rules still apply (`rgb(37, 99, 235)`).
   - **Negative control (`host first without prelude`):** Removing `@layer ns-plugins, ns-app;` flips the declared layer order to `['ns-app', 'ns-plugins']` and flips the computed color to the plugin rule (`rgb(220, 38, 38)`).

## Validation Executed

- `deno test --allow-all packages/fresh/tests/vite-rfc0010-plugin_browser.ts`: **4/4 passed** (3 production `.output/` builds asserting `1` bundled `@preact/signals-core` copy in both `public` and `server` + 1 Vite dev server run).
- `deno task --cwd packages/fresh check`, `lint`, `fmt:check`, `test`, `publish:dry-run`: **PASS** (`tests/fixtures/` excluded from publish simulation).
- `deno doc --lint packages/fresh/src/application/vite/vite.ts`, `deno task arch:check`, `deno task check:mcp-export-corpus`: **PASS**.
