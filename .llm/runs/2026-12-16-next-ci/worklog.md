# Pull request checks for next

Base `e39d5eb60b90d7bbd59422ff5204988584f60179` was the tip of both main and next.
The [branch rules](https://github.com/rickylabs/netscript/rules/29725688) apply only to
`refs/heads/next`. I compared their readback with the rules on main. Both require a PR,
linear history, and the quality, check-test and deps-report contexts. They block deletion
and force pushes. The next ruleset has no bypass actors. I checked the effective rules
on next-fresh3 and next-drizzle-v1 as negative controls. Both lists were empty.
The original main ruleset was identical before and after.

## Workflow scope

Compared each workflow byte for byte with the base, allowing only the insertion of
`, next` in the four pull_request branch filters. The remaining five PR workflows
accept all bases. Existing paths, activity types, labels and draft guards still apply.
No changes to deployment, push, release or publishing rules. A push to main that
modifies pages.yml still follows the existing Pages workflow.

## Local validation

- The structured test wrapper passed 122 tests with no failures or skips using
  `--allow-all --frozen .github/scripts/ .llm/tools/release/canary-notes_test.ts`.
- The structured check, lint and format wrappers covered both changed TypeScript files.
  The first lint invocation excluded .llm and identified four regex spacing errors in
  the workflow test. I corrected the regexes and ran with the root lint rules and
  formatting options without the root file selection filters. Both files passed.
- This change affects CI configuration and tests. The separate Fresh S1a runtime
  validation belongs to #2990. Check the hosted scaffold result on the CI change itself.

## Rollout

Merge the workflow change through main and sync the reviewed change through the first PR
into next. Verify the required contexts and breaking-migration on that PR. Keep the two
feature PRs in draft until the sync lands. If coverage fails, keep protection active,
repair the filters through review and repeat the check on the new merge result.
