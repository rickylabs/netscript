# Scope Overlay — Docs

Use this overlay for RFCs, README files, knowledge-base pages, harness docs, run artifacts, and
doctrine-facing documentation.

## Doctrine Boundary

Docs may describe either current state or doctrine target state. Keep those separate:

- `.claude/` describes current repo reality and points to doctrine status.
- doctrine files define package/plugin target rules.
- harness files describe agent operating procedure.
- run artifacts describe one run.

## Additional Read First

- current authoritative doc being changed
- source code, package README, RFC, or run artifact the doc must match
- doctrine file and section when the doc references package/plugin rules
- `../DOCTRINE-REF.md`

## Additional Gates

| Gate             | Requirement                                                     |
| ---------------- | --------------------------------------------------------------- |
| Source alignment | Every prescriptive claim points to doctrine, RFC, or code       |
| Scope separation | Current-state docs do not silently become target-state doctrine |
| Link integrity   | Referenced local paths exist                                    |
| Terminology      | Names match doctrine and `.claude/09-glossary.md`               |
| Drift log        | Material mismatch is recorded in run `drift.md`                 |

## NetScript Docs Gate Set

For documentation changesets (paired with Harness `profiles/docs.md` for the writer/review loop),
audit the whole changeset against this NetScript gate set:

| Gate                       | What it checks                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `deno task docs:links`     | Internal links resolve and the changeset leaves no dangling references.                                                |
| `deno task docs:copy`      | No file has more copy findings than its baseline (F-21). The rules are in doctrine chapter 12.                         |
| Site build                 | The documentation site builds cleanly with the changeset applied.                                                      |
| Internal-wording scan      | Changed public lines contain no issue/PR numbers, internal project names, or internal process vocabulary.              |
| Versionless-specifier scan | Pinnable `jsr:@netscript/*` examples use the `{{ releaseSpecifier }}` convention.                                      |
| Command/API accuracy       | Every documented command family is sampled against the live public entrypoint; API claims are checked with `deno doc`. |
| Template/generated drift   | Generated barrels, registries, and described output match their source templates.                                      |
| Navigation/front matter    | New pages are navigable, have correct front matter, and are not orphaned.                                              |
| Prose quality              | Heading structure, context, redundancy, and command setup are reader-ready.                                            |
| Cross-page consistency     | Changed claims do not contradict the rest of the documentation tree.                                                   |

### Gate log

Record one row per gate in the run artifact (structured for later pattern-mining into
`.llm/tools/docs/` automation):

| Column     | Content                                                    |
| ---------- | ---------------------------------------------------------- |
| Gate       | Gate name from the table above.                            |
| Command(s) | Exact commands executed.                                   |
| Scope      | Files, pages, command families, and changed lines covered. |
| Result     | `PASS` or `FAIL`.                                          |
| Findings   | Concrete file/line/claim findings.                         |
| Proceeded  | Fixed in place, returned to writer, or blocked.            |

## False-Done States

- Polished prose duplicates doctrine instead of referencing it.
- A README declares compliance while `arch-debt.md` still has open entries.
- Knowledge-base docs describe only current state and omit doctrine status.
- Harness docs grow into a second doctrine.

## Rescope Triggers

- The doc cannot be accurate without a code audit.
- A knowledge-base update discovers stale architecture claims.
- A docs request reveals a doctrine conflict that needs a new plan.
