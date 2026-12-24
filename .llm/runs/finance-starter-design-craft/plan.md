# Plan: design of the finance starter (Alder)

- **Run ID:** `finance-starter-design-craft`
- **Issue:** `Refs #3075` (merged with #3242), part of #3071, milestone 33 "Design System"
- **Base branch:** `next` (`c4ed21c5b`)
- **Feature branch:** `feat/finance-starter-design-craft`

## Goal

Bring the pages of the finance starter to the level of the shop, assistant and analytics starters.
The service, the database, the roles, the jobs and the webhooks work already and keep their behavior.

## Archetypes and scope

- `packages/cli`: Archetype 6 (CLI tooling). Only templates of the finance starter, its tests and its
  end-to-end probe change. One line of the analytics starter changes with the chart library.
- `packages/fresh-ui`: copy-in registry. Existing parts get small options. No new item.
- `packages/charts`: existing parts get small options. No new part.
- Overlays: `SCOPE-frontend.md`, `SCOPE-docs.md`.

## Locked decisions

1. **Screens are designed as real pages.** The generated app runs locally, each screen is built there
   from registry parts, and it is then taken into the Figma file as editable layers with variables,
   text styles and component instances. Both reviewers grade the Figma exports. Corrections go into
   the templates first and into Figma after that. So the design and the code cannot drift apart.
2. **Registry parts first.** A hand-made table, field, choice, dialog or panel is replaced by the part
   of the registry. Where a part lacks something that any finance page needs, the part gets the option.
3. **Theme.** Studio Cloud with a deep green, stone gray, a soft ground, IBM Plex Sans for text and
   numbers, Instrument Sans for titles, medium corners and no shadows.
4. **`finance.css` holds layout only.** Colors, fonts, corners and text sizes come from `--ns-*` roles.
5. **Charts only through `@netscript/charts`.**

## Slices

- S1: registry and chart options, with tests.
- S2: pages, islands and styles of the starter.
- S3: sample data and audit texts that the pages show.
- S4: tests, end-to-end probe, README, size budgets, coverage of the theme styles.
- S5: Figma file, two independent design reviews per round, bundle with the pictures.
- S6: review of the running app by the same two seats, gates, separate IMPL-EVAL.

## Gates

- `cd packages/fresh-ui && deno task test`, `styles:check`
- `deno task check:assets-barrel`, `check:publish-assets`, `check:aspire-version-parity`,
  `quality:cli`, `quality:gate`, `publish:dry-run`
- `deno task docs:copy packages/cli/src/kernel/assets/starters/finance/README.md.template`
- `jobs_test.ts`, `finance_starter_test.ts`, `setup_test.ts`
- `scaffold.finance` with the browser walk
- `drizzle-starters-postgres_live_test.ts` on PostgreSQL 18
- Hosted CI with `ci:full`
