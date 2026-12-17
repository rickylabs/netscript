# RFC 0017 S3d-2 · isolated Fresh UI certification · #2808

Local `feat/fresh3-s3d-2-local` follows [S3d-1](../2026-12-16-fresh3-s3d-1/worklog.md)
at `f8021d44361c05a842359339e5c7d54af015d9af`. Ten paths including these
two records. Eight implementation paths, with the only package change being
the new Fresh UI member task. No package dependency, CLI, scaffold, primary
lockfile, shared catalog or release changes.

## Reproduce

Run `deno task --cwd packages/fresh-ui test:preact11` with Deno 2.9.8 and
Playwright's Chromium installed or set `CHROMIUM` to a compatible executable.
This run used Playwright Core 1.63.0 with Chromium 159.0.8154.6 at
`/home/agent/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`.

- `722552428126ac9e7b0f73f750975fe9cfdb0ede` added the frozen harness and
  certified the production build. The initial isolated task ran 23 tests
  in three suites, with the full A2UI renderer and MCP Apps suites and the
  native-status suite. Raw transcript SHA-256
  `2821d226f17643a047d2f7138e103988c1a8ae4cdc0ac3bbb80fe497e4f81eb6`.
- `f2015ed00bb67220370f473cf03ef0544a371857` extended only the isolated launcher and new lock. The
  isolated member task ran 232 tests in 48 suites, including every initial
  test, the full runtime and registry/components/ui test directories,
  catalog compilation, consumer JSX, data grid, navigation, resizable,
  chart data and docs primitives. The same 48 suites passed 232 tests under
  the existing Preact 10 member lock. No filters or ignores. The harness's
  lint and format checks and the registry embedding check passed.
- Each run type-checked 324 source and registry files, all 13 declared
  entrypoints, four CLI-installed TypeScript files, the route, island,
  builder and browser driver. The isolated configuration has strict mode
  and isolated declarations enabled. Scratch controls gave TS2322 on a null
  string assignment and TS9007 on an unannotated inferred return.
- The CLI ran with its frozen workspace from the repository using
  `packages/cli/bin/netscript-dev.ts ui:add button --project-root <app> --json`.
  Checked the copied Button, Spinner, cn and public-types. The generated app
  used the actual installed Button to mutate the collection, refetch the
  query, update the surface and load the MCP guest.

## Browser results

Vite built client, SSR and Nitro production output. A bundle hook checked
the resolved Preact, compat and hooks files and rejected React modules in
both client and SSR output. The driver ran `.output/server/index.mjs` from
the generated deployment directory with Deno's native abort semantics,
binding loopback on port zero. The second origin was the actual Fresh MCP
proxy handler with only the deployment origin allowed. Each process,
listener, page and temporary app was scoped to the run.

1. Held scripts before boot. The live query's first row, the server-seeded
   Query result, a bound A2UI heading and the catalog Badge appeared in
   HTML. Before boot the valid MCP frame awaited a resource and the
   same-origin control was blocked. Neither mounted an iframe.
2. Hydration kept focus, a typed draft and selection [2, 6]. Replaced the
   value through a real input after boot, then inserted a second row,
   updated the A2UI model and refetched the query. The copied buttons,
   field and Badge stayed connected. The server seed survived until refetch.
3. At 1280 × 800, Dialog, Sheet and Drawer entered the top layer inside
   the shared sticky translucent modal fixture. All 48 hit points per opening
   landed inside the panel. Checked backdrop color and coverage, focus,
   Escape, reopening, backdrop dismissal and focus return. The nonmodal
   control stayed outside the top layer.
4. McpAppFrame exchanged initialization messages with an actual nested guest.
   Checked the sandbox flags and no-referrer attribute, the blocked same-origin
   case, the opaque guest origin and denied cookie and parent DOM access.
   No page errors, console errors or unsuccessful HTTP responses.
5. Independently ran the existing eighth Fresh suite from `packages/fresh`
   with `deno test --frozen --allow-all ./tests/mcp-two-origin-sandbox_browser.ts`
   on the workspace graph. One passed, including spoofing, popup and top-nav
   blocking and direct-resource URLs. See the [launch conditions](./drift.md).

## Receipts

The following ten gates ran on `722552428126ac9e7b0f73f750975fe9cfdb0ede`.
Verified canonical request hashes, distinct invocation IDs, both Git HEAD
fields and PASS/0. Local raw receipts are under
`.llm/tmp/gate-receipts/fresh3-s3d-2-722552428/`. The member checked and
linted 493 files. The member test result was 1,101 passes with no
failures or ignores. The lock regression ran five tests. The token task
checked 90 outputs against 96 inputs and 24 theme presets. Assets and
MCP generators yielded no changes. Publish was a dry-run only.

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `279c15af52de31a3891bd3f2612b20152961f1c8ce05a4e2989ec4229b6acd0c` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `b2fffbacb1a30836f09dd2dc3ff6e8af988af90a90ad33dde0b858105a6f9413` |
| `deno task --cwd packages/fresh-ui test` | 0 | `69ae5c9d1cb7ccaaa15a9c041fd1b7feab399678bfc2cf15340651a274ee04d8` |
| `deno task check:assets-barrel` | 0 | `e56b10a2a839f6214478a29ded3850e1bdc1f3b6995beddb25790527c8e3af69` |
| `deno task check:mcp-export-corpus` | 0 | `a13abfb0c7186bf4fd1a63bbef423f52e4a026838abd9caf40745ba9997ce09b` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `d6e34006c2c7db6beb6389d40f27fb3ac0c599016757306e4742070b6b1fb1d0` |
| `deno task quality:gate` | 0 | `d2ddada2ff8bc5a99b630f846664b70ade1f28094afd8f4e19a286db844bfea2` |
| `deno task --cwd packages/fresh-ui tokens:check` | 0 | `281519376068f88669c38385d7b0b82e8b2c5cb2204a1f65baa3253780194f01` |
| `deno task check:publish-assets` | 0 | `2536a44aae5397e3ba7e61a89b933df171a092f5187921a0c8763e555e0f58ab` |
| `deno task publish:dry-run` | 0 | `6ae1a5bac18f6d0e8f1948c1580332204c5635138c67d217c5c5cfee693e72c5` |

Repeated the member check and lint at the harness-only follow-up
`f2015ed00bb67220370f473cf03ef0544a371857`. Both passed on all 493 files.
Local receipt directory is `.llm/tmp/gate-receipts/fresh3-s3d-2wide-f2015ed00/`.

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `24b627e79c305fa7a399667eb06bf9aa31da14d9c653297f4132356bfda39aed` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `901bde0da606be52fa2b1d67a58e8d25dea928db44b0031b2e65397f8d88fcac` |

## Supplemental hashes

After the harness-only follow-up, the deployed member task, its 48-suite
counterpart under the member lock, harness formatting and lint, and the
embedding check ran at the follow-up SHA. The ten receipts above are for
the initial implementation. No full CLI runtime E2E or merge-readiness
verdict. Raw logs and probes are local in
`.llm/tmp/fresh3-s3d-2-722552428/`.

| Input or transcript | SHA-256 |
| --- | --- |
| Root lock | `696cf36ab3a7285ce9adee90b07d3c90a167683ee37bf466a4edbd2e3b876161` |
| Member lock | `911876ad9fb78e5a4a9a91188d1ce616e657302f2bb615fb1904085b0b65fed3` |
| Isolated manifest | `4006c1ca500c2763b8304d504d56598385c79af79377ccddc6e13bec522d4d67` |
| Isolated lock | `3caa42f790302fba4c1210c50d1811ab2048789f47d4ad92ed46f43bd099572c` |
| 2wide-run | `4ddb44cc2cb37d5c130e50946292888c3616e01ad073ade72090b994857b32d7` |
| 2wide-member | `aa06b568c00be7d402cb39396939f9b92c4168d07b7d0bcf381ea7855ca5b244` |
| 2wide-style | `5db6cb66cd3b09d45673fa7910cc641c320dde2c1d38689ad4c7ef265a2efd08` |
| 2wide-embed | `ad1c2e31871bfd55c3d0074ae162daf48c5b9973d72822288333302d04720de0` |
| 2-sandbox | `0d0beeea17c32f2e4fd91909e87fe212f130c44c2624ad3e62cebdb9d7e66f9c` |
| 2-render-browser | `4365cc765595b23e7f90d8ee09f637278117fa247c6e08efafa7f11c1d11a5e1` |
| 2-no-browser-condition | `6f1a7141e8f01cb820a2440f66e573829835aed7bf0ea44b4b88e40dff459770` |
| 2-native-react | `e74c453ae7a6c71dfaac8d1f81562948bf3ed8e0707354f2edab3ffa0d46cd0e` |

Hashes in the table cover raw file bytes, including carriage returns from
Nitro shutdown. Checked the production and negative-control server ports
after exit. All were closed and the isolated Playwright CLI daemon directory
had no registered session. Remote next-fresh3 still pointed to
`86b6b59d089dfb8899c313d8839ed16da234242e` on the final read-only check.
