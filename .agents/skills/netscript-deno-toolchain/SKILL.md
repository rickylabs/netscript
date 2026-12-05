---
name: netscript-deno-toolchain
description: The Deno 2.9 native dependency, release, and inspection toolchain (deno outdated/update/why/info/add/remove/audit/ci/bump-version/publish/pack/doc, catalogs, isolatedDeclarations, task dependencies + input caching). Use BEFORE hand-rolling dependency bumps, version checks, registry curls, publish scripting, or doc generation in the NetScript workspace — these built-ins replace most ad hoc tooling and the per-dep curl loops that burn tokens. Pairs with the .llm/tools/deps toolbelt and the netscript-tools skill.
---

# NetScript Deno Toolchain (2.9)

Deno 2.9.x ships a full first-class dependency + release toolchain. **Prefer it over reinventing.**
This skill is the command map; the repo wraps the noisy ones in `.llm/tools/deps/` (structured
JSON). Use the wrappers for agent decisions, the raw commands for one-off interactive work.

**MANDATE (harness runs).** Dependency/version/"is-latest"/"is-this-import-dead"/publish-install
evidence MUST come from the `.llm/tools/deps/*` wrappers, exposed as
`deno task deps:latest|outdated|why|audit|prod-install` — never a hand-rolled registry `curl`, and
never `deno outdated --latest` for "latest" (see the trap below). This skill is the **canonical
home** for the command map and the gotchas; other skills (e.g. `netscript-tools`) cross-reference
here rather than restate them.

Repo is on **Deno 2.9.8** (Windows + WSL). Targeted `deno check` must pass `--unstable-kv`.

## Fresh explicit prereleases

Deno's default 24-hour dependency-age policy can block a freshly published explicit prerelease. For
the release-verification path that deliberately consumes a just-published canary, use the exact
version with a narrowly scoped bypass. Set `NETSCRIPT_CANARY_VERSION` to that exact just-published
canary version, then run:

```bash
deno add --minimum-dependency-age=0 "jsr:@netscript/service@${NETSCRIPT_CANARY_VERSION:?set to the exact just-published canary version}"
```

Deno 2.9.3 rejects `--minimum-dependency-age`; denoland/deno PR #36099 (commit `5dd39c7458`) fixed
the flag in 2.9.4, and the fix is included in 2.9.5. On 2.9.5 the command above writes the exact
prerelease. Do not add the bypass broadly: it intentionally overrides the age policy only where
release verification must install an artifact published moments earlier.

JSR does **not** provide an `@canary` tag. `jsr:@netscript/service@canary` still fails on Deno
2.9.5, so release docs and automation must retain an explicit `releaseSpecifier` / exact canary
version.

## The one trap that matters

`deno outdated --latest` **ignores semver AND surfaces pre-release tags as "latest."** It once
reported `@fedify/fedify 2.3.0-dev.*` as latest while the real stable was `2.2.5`, and a dependency
audit then defended an outdated pin. **For "is this the latest stable" always use
`deno task deps:latest`** (registry stable channel: jsr `meta.json.latest` / npm `dist-tags.latest`,
pre-release filtered). Never trust `--latest` alone.

## Dependency commands

| Command                                              | Use                                                 | Repo wrapper                                                           |
| ---------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------- |
| `deno outdated [--recursive] [--latest]`             | inventory of outdated deps (lock-aware, transitive) | `deno task deps:outdated` (→ JSON, flags prerelease rows)              |
| _registry stable check_                              | the authority for "latest stable"                   | `deno task deps:latest` (`--behind-only`, `--filter`, `--fail-behind`) |
| `deno why <pkg>`                                     | why a package is in the graph (provenance)          | `deno task deps:why <pkg>` (+ source-usage grep → dead-import flag)    |
| `deno info [<module>] [--json]`                      | resolved module graph / cache paths                 | —                                                                      |
| `deno update [<pkg>] [--latest]`                     | rewrite specifiers to newer versions                | prefer manual catalog edits for review; see Catalogs                   |
| `deno add npm:<pkg>` / `deno add jsr:<pkg>`          | add a dependency + update imports                   | —                                                                      |
| `deno remove <pkg>`                                  | drop a dependency from imports                      | —                                                                      |
| `deno audit [--level critical\|high\|moderate\|low]` | advisory DB scan of the graph                       | `deno task deps:audit` / `deno task audit:critical`                    |

Dead-import sweep: `deps:why <pkg>` → `fullyRemovable: true` (no source usage + not in graph) means
the import-map entry is safe to delete.

## Standalone browser npm project

The private `tools/fresh-ui-browser` npm manifest/lock is separate from the Deno workspace. Root
`deps:census`, `deps:latest`, `deps:outdated`, `deps:why` and `deps:audit` accept
`--project tools/fresh-ui-browser`; put the package after or before the selector for `deps:why`.
The internal root router keeps shipped consumer `outdated.ts`/`why.ts` byte-identical. Default
workspace reports identify the excluded project and selection command; census inventories it too.

Selected census reads the owning v3 lock. Latest and outdated use the existing stable resolver with
locked direct versions (`locked-stable`), not native cold `npm outdated`, which can return a false-clean
empty report without node_modules. No transitive freshness or semver-wanted upgrade is claimed.
Provenance uses `npm ls <pkg> --all --package-lock-only --json`; audit uses
`npm audit --package-lock-only --include=dev --ignore-scripts --json --audit-level=<level>` and
preserves advisory data and covered counts. These inspections do not install or rewrite locks.
Project-mode source-pruning inference and production install are explicitly unsupported.

Selected exits: report0; opted-in `--fail-behind`/`--fail-on-find`1; invalid usage/selector or
unsupported mode2; operational/lookup/lock error3. Failed lookups never mean up to date. The native
npm and fetch interfaces are injected in root tests; live probes go in run evidence. Exact examples
and paired Dependabot/baseline engine ownership are in `tools/fresh-ui-browser/README.md`.

## Install / CI commands

| Command                                    | Use                                                                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `deno ci`                                  | frozen install of the full graph (fails if lock would change) — the quality lane (`check`/`lint` need dev deps)                                                          |
| `deno ci --prod [--frozen] [--skip-types]` | frozen install of the **production** surface only — proves the _published_ surface installs without dev deps. Additive, not a replacement. `deno task deps:prod-install` |

Never pass a reload flag (`--reload` / `deno cache --reload`) or delete lock files without approval.

### Moving locks from Deno 2.9.5 or older to 2.9.6+

Deno 2.9.6 changed npm package IDs by flattening single-resolution peers
([denoland/deno#36608](https://github.com/denoland/deno/pull/36608)). A project with a lock written
by Deno 2.9.5 or older must refresh that lock with the new runtime before using Deno 2.9.6+.
Keeping the old peer-suffixed IDs can cause `ERR_MODULE_NOT_FOUND` at runtime even when type-checks
and frozen installs pass. This is a lock migration, not a dependency upgrade: the resolved
`package@version` sets and integrity hashes must remain unchanged.

For a consumer workspace, select Deno 2.9.8 and run `deno install --lockfile-only`. Deno reuses
recorded IDs when no resolution is needed, so an unchanged lock does not prove migration. To force
native re-resolution, temporarily add a `package.json` npm override for a package already resolved
to one version, using that **same exact version**. Run `deno install --lockfile-only`, restore the
original manifest (remove only your temporary manifest if none existed), and run the install again.
Review the resulting IDs and compare resolved versions and integrity hashes before committing.
Then run `deno ci` and the project's runtime tests. Do not delete a lock or cache to migrate.

In this repository, the same-version override recomputes the root and Fresh UI npm graphs. Run
`deno task --cwd packages/fresh-ui lock:update` for the private lock and
`deno task deps:refresh:desktop-lock` for the prepared desktop reference. Refresh the Expo lock
with the reference command below and the docs-site lock with
`deno install --lockfile-only --lock=deno.lock` from `docs/site`. Keep historical run-evidence locks
unchanged. Compare resolved versions before and after every maintained lock refresh, then require
the dependency checks and runtime suites to pass on the new runtime.

While a temporary `package.json` exists, it changes Deno's default node_modules mode. Pass
`--node-modules-dir=none` to checks that normally use the global cache; the private lock task accepts
this as `deno task --cwd packages/fresh-ui lock:update --deno-arg --node-modules-dir=none`.
After restoring the manifest, rerun the ordinary lock task to preserve its workspace metadata.

### Nested reference lock after dependency changes

`resources/examples/expo-streams/deno.lock` freezes the React fixture in the reference compiler
context. Its local imports resolve workspace source, so dependency ranges outside the reference can
also invalidate it. Refresh this lock with every dependency change affecting that graph. From
`resources/examples/expo-streams`, use the normal install flow:

```sh
deno install --lock=deno.lock --frozen=false --entrypoint stream-react.fixture.ts
```

Commit the resulting lock delta with the dependency change. `deno task deps:check` starts with
`deps:check:reference-locks`, a native frozen entrypoint install that fails before the other
dependency audits and prints the repair command. It neither executes the fixture nor rewrites the
lock. This guard supplements the SDK suite's frozen fixture test; it does not replace it.

## Catalogs (2.9; member resolution needs ≥ 2.8.3)

- A root `deno.json` `catalog` block centralizes versions; members reference `"<pkg>": "catalog:"`.
- **`catalog:` is npm-only.** `npm:<pkg>@catalog:` works; bare `"<pkg>": "catalog:"` works for npm.
- **JSR deps cannot use catalog.** `jsr:pkg@catalog:` is rejected (`Invalid package specifier`) and
  a `jsr:`-valued catalog entry warns `Invalid version requirement`. Keep JSR deps as inline `jsr:`
  specifiers with explicit ranges. (Verified on 2.8.3 and re-verified on 2.9.0 — this is a Deno
  constraint, not repo choice.)
- Catalog values are bare version requirements (e.g. `"^10.29.2"`), not full specifiers.
- `publish:dry-run` materializes `catalog:` → `npm:<pkg>@<version>` per member before dry-run;
  mirror that when reasoning about what consumers receive.

## Release commands

| Command                                                         | Use                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `deno bump-version [--prerelease <tag>]`                        | bump workspace member versions (alpha/beta prerelease channel)                                                               |
| `deno publish [--dry-run] [--allow-dirty] [--allow-slow-types]` | publish to JSR; auto-rewrites workspace specifiers. Repo uses `deno task publish:dry-run` (per-member, catalog-materialized) |
| `deno pack`                                                     | produce the publishable tarball for inspection                                                                               |

Four packages are approved `--allow-slow-types` carve-outs (contracts, plugin-triggers-core,
service, plugin); everything else must satisfy `isolatedDeclarations`. Prefer fixing slow types over
carve-outs.

## Inspection commands

| Command                               | Use                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deno doc <module>`                   | **your friend** — read a package's public API without opening source. Use before implementation reads for `@netscript/*` packages.                                                                                                                                                                                                |
| `deno doc --filter <symbol> <module>` | jump straight to one symbol's signature/docs                                                                                                                                                                                                                                                                                      |
| `deno doc --lint <module>`            | enforce documented public surface (publishability gate). For noisy multi-entrypoint output, use the structured wrapper `deno task doc:lint --root packages/<pkg> --pretty` (`.llm/tools/run-deno-doc-lint.ts`) — it lints the **full export map** from `deno.json` (not `mod.ts` alone) and attributes errors per entrypoint/file |

`deno doc` / `deno doc --filter` are the cheapest way to learn an internal package API — far cheaper
than reading the whole module. Reach for them first.

## TypeScript surface (2.9)

- `isolatedDeclarations: true` is on workspace-wide — annotate explicit return/declaration types on
  exported symbols; this is what makes fast `deno publish` type-checking and `deno doc` reliable.
- `lib.node` is default-on in 2.9; `--unstable-kv` still required for KV-touching `deno check`.

## Task runner (2.9)

Deno 2.9 makes two `deno task` features first-class; the repo uses both in root `deno.json`:

- **Dependency tasks** — a task with `{ "dependencies": [...] }` runs its named tasks concurrently
  (capped at CPU count; `--jobs N` / `-j` / `DENO_JOBS` / `1` = sequential) and exits nonzero if any
  dependency fails. `ci:quality` uses this (`check`, `lint`, `fmt:check`, `deps:check`), replacing
  the former hand-rolled `Promise.all` runner.
- **Input-based caching** — object-form `{ "command": "...", "files": [...], "output": [...] }`
  (both are arrays, not `{include}` maps). An unchanged `files` set SKIPs
  (`cached, inputs
  unchanged`); an edited/added input — or a previously **failed** run — always
  re-runs, so a stale or failing result is never masked. `check`/`lint`/`fmt:check` declare `files`;
  the win is the local dev loop (CI runners start cold, so they always run).

## When to use which

1. "What's the latest stable of X?" → `deno task deps:latest` (never `outdated --latest`).
2. "What's behind across the workspace?" → `deps:latest --behind-only` + `deps:outdated`
   (transitive).
3. "Is this import dead?" → `deps:why <pkg>`.
4. "Does the published surface install?" → `deps:prod-install`.
5. "What does this package export?" → `deno doc <module>` / `--filter`.
6. "Any advisories?" → `deps:audit --level critical`.
7. "My run failed and I do not know what is still running", "`behavior.service-health` timed out",
   "ports are already in use", or "there is a `postgres-*` container I did not start" → the
   read-only `deno task maint:leak-check -- --slice-dir <run-dir> --worktree <worktree>`; preview
   positively owned cleanup with `deno task maint:teardown -- ...` and require `--apply` to mutate.
8. Dogfood the current consumer agent bundle → `deno task maint:dogfood-skills`; output is owned by
   the local CLI under `.agents/generated/consumer-skills/`, not hand-authored here.

For repo-native validation wrappers, gate evidence, and git ground-truth, see the
**netscript-tools** skill. For the toolbelt source, see `.llm/tools/README.md` § Dependency toolbelt.
