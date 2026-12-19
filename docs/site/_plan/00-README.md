# Plan for the NetScript documentation

This folder holds the design, the text samples and the plan for the documentation site.

## The site for 0.1.0

Read these in order.

| Document | Content |
| --- | --- |
| [RFC 0000](../../../rfcs/0000-presentation-docs-grading-and-landing-revamp.md) | Which pages exist, their limits and how they are graded |
| [11. UX study](./11-ux-study.md) | Measurements of twelve documentation sites, ten task walks and the user test |
| [12. Content study](./12-content-study.md) | What each page says, its code and its picture |
| [13. Craft list](./13-craft-list.md) | Forty improvements and their state |
| [14. Illustration engine](./14-illustration-engine.md) | How the interactive drawings work |
| [15. Design system](./15-design-system.md) | Tokens, type, depth, motion and components |
| [16. Building the site](./16-docs-engine-plan.md) | Steps, checks and risks |

[`samples/`](./samples/) has the same design as files that open in a browser: components, 17 screens,
the text of ten pages, three interactive drawings, the diagram renderer and the benchmark page.

Wording follows [Public writing](../../architecture/doctrine/12-public-writing.md).

## The site for 0.0.x

Documents 01 to 10, [`briefs/`](./briefs/), [`research/`](./research/) and [`worklog/`](./worklog/)
planned the current site. They stay for reference.

This part is a plan with research and samples. The generated reference in `docs/site/reference/` is out
of its scope.

### Read order

1. [`01-positioning-brief.md`](./01-positioning-brief.md) — what NetScript is, who for, core values,
   USPs, the "why." Public/marketing-facing narrative.
2. [`02-information-architecture.md`](./02-information-architecture.md) — full nav tree, Diátaxis +
   learning-curve layering, breadcrumb/learning path, and explicit **delete / rewrite / keep** calls
   on current content.
3. [`03-page-outlines.md`](./03-page-outlines.md) — per-section content outlines for every major page
   (landing, quickstart, concepts, each capability, advanced, examples): order, callouts, code-sample
   strategy.
4. [`04-engine-and-components.md`](./04-engine-and-components.md) — Lume + Vento component plan
   (callouts, tabbed code, API tables, hero, feature grid, cards), migration cost, recommendation.
5. [`05-build-migration-plan.md`](./05-build-migration-plan.md) — phased, effort-sized rollout; what
   each phase ships.
6. [`06-reference-site-teardown.md`](./06-reference-site-teardown.md) — concrete IA/onboarding/
   component patterns extracted from Laravel, Medusa, TanStack, Astro, Lume + Vento, and which to steal.
7. [`07-questions-for-user.md`](./07-questions-for-user.md) — crisp questions to lock tone, themes,
   and market positioning before authoring begins.
8. [`samples/`](./samples/) — illustrative drafts (a landing page and a callout component) showing the
   target bar. Samples, not final pages.

### Verdict baseline (the problem we are solving)

The site's **chrome and theme are excellent** (fresh-ui `--ns-*` tokens, SidebarShell, dark/light,
pagefind search) and the **22 generated reference units are stunning** — keep both. The failure is
**content scope, ambition, and marketing grade** in the non-reference lane:

- **Landing (`index.md`)** — a bare Diátaxis directory. No hero, no "what is NetScript," no "why,"
  no audience, no feature grid, no social proof. This is the worst offender.
- **Tutorials** — exactly **one** tutorial (getting-started). No learning path, no second lesson.
- **How-to** — exactly **one** guide (add-a-plugin). No real recipe library.
- **Explanation** — **two** pages (architecture, plugin-model). These are *genuinely good prose* and
  are largely salvageable; they are just isolated and under-linked.

So "placeholder garbage" = **thin coverage + no marketing-grade entry experience**, not lorem ipsum.
The plan treats the existing explanation prose as a quality floor to preserve and build around, and
targets the landing + tutorial + how-to lanes for the biggest lift.

### Research provenance

- **NetScript identity**: read `AGENTS.md`, the 10 doctrine files under
  `docs/architecture/doctrine/`, and the READMEs + `mod.ts` quick-examples of the full package set
  (sdk, service, contracts, plugin, aspire, telemetry, fresh, fresh-ui, cli, database, kv, cron,
  queue, logger) plus the four plugin-core packages and four `plugins/*` packages.
- **Deliverable**: read the CLI scaffold pipeline (`packages/cli/src/kernel/application/scaffold/
  init-pipeline.ts`) and the scaffold asset templates
  (`packages/cli/src/kernel/assets/app/**`, `.../aspire/**`, `.../database/**`).
  **Path taken: template-reading.** Deno 2.9, .NET 10, and Node 22 are all present, but the full
  `scaffold.runtime` E2E (which restores + boots Aspire) is expensive and the mission is plan-first;
  the scaffold templates state precisely what ships, so a live boot was not warranted for a plan.
- **Reference sites**: fetched Laravel, Medusa, Astro, TanStack Query, Lume, and Vento docs; findings
  in `06-reference-site-teardown.md`.
