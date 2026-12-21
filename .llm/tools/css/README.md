# Component CSS validation

Three checks keep component CSS honest. `deno task css:test` runs the first two; `deno task
css:parity` runs the third.

## Budgets and the checkout-location regression

`packages/fresh-ui/tests/publish-size.test.ts` enforces the component CSS limits. The limits and
their growth policy live in one place, `tools/docs-site/fresh-ui/payload-budgets.ts`:
`componentCss` is the global ceiling for every shipped non-theme registry stylesheet, and
`blocksCss` measures the block stylesheets within it. A raise must follow the policy recorded there. Do
not quietly raise a limit to make CI pass.

The inventory excludes `registry/theme/` after paths are made relative to the package, so a
checkout directory named `theme` cannot change what is measured. `css-budget-location_test.ts`
runs the real `shipped component CSS` test inside an ordinary checkout and a `theme`-named one. The
registry catalog and contract are stubs; the budgets are the real file. It also proves that stale
shipped CSS, unshipped authored CSS, and oversized raw and gzip payloads still fail.

## Static rule comparator

`.llm/tools/fitness/compare-css-parity.ts` compares two stylesheets (or directories) rule by rule
without a browser. It resolves nesting and selector lists, normalizes formatting outside quoted
strings, and keeps cascade order: rules that set the same property and swap places, or cascade
layers that swap places, are regressions. Its suite also parses the whole shipped registry.

## Replay the #2558 Utility parity proof

Install the pinned browser harness, then run from the repository root:

```sh
npm ci --ignore-scripts --prefix tools/fresh-ui-browser
npm exec --prefix tools/fresh-ui-browser -- playwright install --with-deps chromium
deno task css:test
deno task css:parity --output .llm/tmp/css-parity
```

By default the replay compares the committed #2558 inputs: the baseline
`fixtures/utility-2558.json.gz` (52 original stylesheets, base and Utility tokens, 265 rendered
specimens) against the committed after-tree `fixtures/utility-2558-after.json.gz` (the same 52
sheets and base tokens at the rewrite commit). No historical checkout, backend or Aspire is needed.
The manifest pins both archives by compressed and uncompressed SHA256, plus the original proof's
input hashes. A replay passes only when it reproduces those exact inputs.

It checks parsed rule order, selectors, declarations and media conditions in Chromium. Then it runs
`tools/fresh-ui-browser/variant-parity.ts` over the 265 specimens at 390 and 1280 pixels, in light
and dark, at rest, hover, focus and pressed, including pseudo-elements. That is 2,388,000
computed-style comparisons and a before/after PNG equality check per scene. It writes `parity.json`,
`rules.json`, the detailed Utility report and eight PNGs to the output directory. Coverage is
Chromium-only. Screenshot hashes may differ between browser versions; the before/after equality
contract does not.

`--candidate <package-root>` checks another tree against the baseline instead, for example
`--candidate packages/fresh-ui`. The candidate's CSS inventory must equal the baseline's. The
current package has added and changed sheets since #2558, so that check fails closed until the
baseline is refreshed. `--baseline file.json.gz` selects another baseline with its own manifest.

A rule difference or a visual difference exits nonzero. So do a missing or changed inventory, a
corrupt archive, an unsafe fixture path, an incomplete proof and unsupported nesting. The rule
comparator supports one compound parent with leading `&` descendants. Parent lists and other
nesting forms fail closed, because naive substitution can hide specificity differences. The
`.browser.mjs` suffix keeps browser-only tests out of Deno's default suite; `css:test` runs them
after the Deno tests.

## Maintain the baseline

Keep both #2558 archives immutable. To prove a later mechanical rewrite of the current
stylesheets, capture a new baseline in a reviewed PR. Include the real rendered specimens, every
source CSS and token byte, provenance, manifest hashes, and positive and negative proofs. New CSS
files must extend the inventory; they cannot silently drop out of the comparison.

The Fresh UI browser workflow runs `css:test` and `css:parity` through durable gate receipts and
uploads the reports and screenshots even on failure. Changes to this directory, including the
compressed fixtures, select that lane. Reports and temporary extraction directories are never
committed.
