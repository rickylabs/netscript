---
name: fresh-ui-horizontal
description: Execute @netscript/fresh-ui design-system slices (registry → scaffolded UI page) under Harness v3 — follow the L0/theme/README authority chain and the run's LOCKED slice table; record divergence in drift.md, never improvise.
---

# SKILL: fresh-ui horizontal implementation (registry → scaffolded UI page)

Audience: a follower model (e.g. GPT 5.5) executing design-system slices
for `@netscript/fresh-ui` under Harness v3. Follow these rules literally;
when reality diverges, append to the run's `drift.md` — never improvise
silently.

## Authority chain

1. `l0-conventions.md` (alongside this skill) — the L0 contract (layers,
   attributes, token rule, motion rule, copy fidelity).
2. `theme-authoring.md` (alongside this skill) — the theme contract.
3. `packages/fresh-ui/README.md` — surface, catalog, validation commands.
4. The LOCKED slice table in the run's `plan.md` — never rescope a locked
   slice; out-of-scope findings become drift entries, not work.

## The horizontal loop (one component, end to end)

Each horizontal slice carries a component from registry source to a
validated page in the consuming app. Stages, in order — no stage may be
skipped:

1. **Registry source** (framework worktree, `packages/fresh-ui/registry/`)
   - L2 component (registry metadata `layer: 2`; vNext L3 open-code
     component): `components/ui/<name>.tsx` + `<name>.css`. May import
     L0/L1 and `lib/`; another `layer: 2` file only as a declared
     composition seam (listed directly in `registryDependencies`, never a
     higher layer) — see `l0-conventions.md` § Layer rules for the mapping
     to the vNext layers and § Composition seams.
   - CSS uses only `--ns-*` variables and `color-mix()` over them; class
     vocabulary `ns-<block>`, `ns-<block>__<part>`, `ns-<block>--<mod>`.
   - Every animation declares reduced-motion behavior (motion rule).
   - Register the item in `packages/fresh-ui/registry.json` (kind, layer,
     files, `registryDependencies` for every cross-item import, collections);
     `tests/registry/l2-composition-seams.test.ts` rejects undeclared seams.
2. **Package gates** (from `packages/fresh-ui/`):
   `deno task check` · `deno task test` · and from the workspace root
   `deno run --allow-read .llm/tools/fitness/check-ds-no-raw-hex.ts` and
   `...check-ds-color-utilities.ts`. New gates get a negative test:
   inject a violation, prove FAIL + exit 1, revert, prove PASS.
3. **Copy to consumer** (repo-genesis worktree): registry tsx →
   `apps/playground/components/ui/`, css → `apps/playground/assets/ui/`,
   islands → `apps/playground/islands/ui/` (rewrite relative import depth
   `../lib/` → `../../lib/`; that is the ONLY allowed content change).
   Verify with `diff --strip-trailing-cr` (checkouts are CRLF; bytes
   differ legitimately). Also sync the framework package copy at
   repo-genesis `packages/fresh-ui/`.
4. **Page integration**: add the component to the gallery route
   `apps/playground/routes/(design)/design/components.tsx` (every
   variant/size/state), and to the relevant app page if the slice says so.
   Import CSS via the styles aggregator, not inline.
5. **Browser gate on the REAL route** (Playwright, dev server from
   `apps/playground`, port printed by vite): SSR 200 + zero console
   errors; theme flip via `button[aria-label="Switch to dark mode"]` both
   ways with computed-style assertions; 390×844 viewport with
   `scrollWidth <= innerWidth` and per-element offender scan;
   `page.emulateMedia({ reducedMotion: 'reduce' })` if the component
   animates.
6. **Tests**: unit tests beside the runtime/lib code; if the public
   surface changed, extend `consumer-render.test.tsx` with a
   consumer-shaped JSX tree.

## Commit & evidence discipline (Harness v3)

- One slice = one impl commit per repo + bookkeeping commit. NEVER amend;
  follow-ups are new commits, hash-recorded.
- Trailer on every commit: `Co-Authored-By: <model attribution line>`.
- Append (never rewrite) `worklog.md`, `drift.md` in `.llm/runs/<run-id>/`.
- Per-slice PR comment with a Gate(s) / Changed / Drift / Commits table — the
  draft-PR commit list + per-slice PR comments are the commit trail (no
  `commits.md`).
- Push both repos after every slice.

## Environment gotchas (verified, will bite you)

- Root `deno.lock` gets mutated by the dev server: restore with
  `git checkout -- deno.lock` before staging. NEVER delete locks or run
  `deno cache --reload`. `git add -A packages/fresh-ui` stages the
  untracked package `deno.lock` — unstage it.
- Targeted `deno check` needs `--unstable-kv`; package tasks use
  `--config deno.gates.json --no-lock`.
- fmt: root config excludes the package; use
  `deno fmt --no-config --indent-width 2 --line-width 100 --single-quote`
  for package CSS/md until the config is unified (doctrine plan C-7).
- rtk shell proxy: `rg` not on PATH, compound `find` predicates fail,
  `cat`-based diffs can error misleadingly — use plain Bash, absolute
  paths, `cmp -s` / `diff --strip-trailing-cr`.
- Token vocabulary: it is `--ns-muted-fg` (NOT `--ns-fg-muted`). Check
  names against `registry/theme/tokens.css` before writing CSS.
- Bash cwd resets to the framework worktree after every command; always
  `cd` with absolute paths.
- `gh` CLI unavailable: use the GitHub MCP `add_issue_comment` for PR
  comments. Raw `git` (not rtk) for verdict-bearing reads.

## Fresh-UI Code Design & Figma Parity Scorecard

When a slice aligns `@netscript/fresh-ui` components, islands, or A2UI/MCP Apps surfaces with
Figma or ships a multi-theme design-system upgrade, pair the browser gate above with an
**independent cross-family visual review** (different model family from the implementer) over
**100% real-Fresh-UI-CSS** Chromium renders (real `tokens.css` + `styles.css` +
`theme-bridge.css` + `presets/*.css` + shipped `registry/components/ui/*.css` and
`registry/islands/*.css` — never standalone inline styles or mocked theme sheets).

### Capture & verification protocol

1. **Exact Figma close-up parity frames:** Render every modified component family in Studio
   Utility Light and Dark at its Figma close-up dimensions (e.g. `520×232` approval card,
   `358×322` touch approval, `800×203` flow diagram, `688×326` MCP App frame, `520×288`
   A2UI surface) plus full `1440×900` desktop and `390×844` mobile screenshots.
2. **1:1 crops & pixel-sampled contrast:** Slice wide boards/renders into 1:1 tiles (never
   judge from shrunk thumbnails) and verify WCAG 2.1 contrast (`>= 4.5:1` body text,
   `>= 3.0:1` UI/icons/focus rings, `>= 1.3:1` dark loading skeletons) directly against
   rendered pixels and built token values.
3. **Parallel code alignment:** Once a review locks clear code-alignment items (`C-*`),
   implement approved code alignment in a clean worktree in parallel with any Figma polish
   pass; hold final release sign-off until post-fix Figma exports and real-CSS renders pass
   side-by-side parity.

### 7-Axis Fresh-UI Code & Figma Parity Rubric (0–10 per axis)

| Axis | What earns >= 8.5 / 10 |
|---|---|
| **1. Real-CSS visual fidelity & craft** | 100% shipped Fresh-UI CSS (`--ns-*` only, zero inline `style={{}}` except dynamic CSS custom properties like `--ns-mcp-app-height`), crisp borders/typography/alignment. |
| **2. Multi-theme & token integrity** | Zero raw hex or missing tokens (`--ns-muted-fg`, never `--ns-fg-muted`); monotonic heading/weight/radius ramps and `>= 3:1` focus rings across every built-in preset × scheme. |
| **3. Hierarchy & breathing room** | Clean visual grouping, consistent spacing tokens, no double borders/insets, zero dead space or duplicated status copy. |
| **4. Dark-mode craft & contrast** | Active states outrank passive ones; dark skeletons legible (`>= 1.3:1`); clear primary vs secondary action separation without washed-out fills. |
| **5. Mobile (`390×844`) & touch ergonomics** | `scrollWidth <= innerWidth`, `>= 44px` (`48px` primary) stacked touch actions with commit last, `white-space: nowrap` on code/identifiers so short slugs never split mid-token. |
| **6. Semantic & protocol completeness** | Canonical `data-scope`/`data-part`/`data-state` anatomy, accurate ARIA roles (`alert`, `status`, `<dl>`, `<time>`, native `<dialog>`), zero undeclared or upward registry-item imports (`layer: 2`/`3`), honest security/trust chrome. |
| **7. Figma Parity Score** | Side-by-side comparison of real-Fresh-UI-CSS renders against post-fix Figma exports: `<= 1px` geometry tolerance on close-ups, matching copy/parts/states, and synchronized status→tone tokens. |

Every review outputs four structured sections: **Verdict** (`APPROVE` or `CHANGES_REQUESTED`),
**7-Axis Scorecard table** (score + one-line takeaway per axis, including **Figma Parity
Score**), numbered **Blocking (`B-*`)** / **Polish (`P-*`)** / **Code-Alignment (`C-*`)**
findings with file/crop evidence and concrete fixes, and a **Gate Verification Matrix**.
Nothing ships with an open `B-*` finding or any axis `< 8.0`.

## Hard prohibitions

- No self-evaluation, no merging, no editing locked plan tables.
- No raw colors / stock Tailwind palette utilities in components (gates
  enforce; allow markers `ds-allow-raw-color` / `ds-allow-color-utility`
  only with a documented platform reason).
- No undeclared or upward imports between registry items (`layer: 2`/`3`,
  the vNext L3/L4): a sideways import is a declared seam in
  `registryDependencies`; shared behavior goes down (L0/L1), larger
  composition up to a `layer: 3` block.
- No new dependencies without checking Web Platform / `@std/*` first.
