---
name: netscript-design-review
description: "Grade Figma frames or a running interface against references, identify concrete visual and usability defects, then verify revisions. Use for design critique, screenshot comparison, implementation fidelity and iterative UI review."
---

# Review a design or a running app

Start with one task a person should finish. For example, follow a customer from choosing a product
through checkout. Agree on the screens, reference examples and pass mark. Use 9 out of 10 unless
the user sets another target. Keep the same criteria, references and scenarios across rounds.

## Collect comparable evidence

- **Figma.** Inspect the frame and its nested layers at the intended size. Read prototype connections
  and follow the task in presentation mode when possible. Save the frame links, revision and renders.
  A screenshot can show an action's label. It cannot prove that the action works.
- **Implementation.** Run the generated app with representative sample data. Capture the real route
  after fonts, images and charts settle. Match the reference viewport, theme, data and interaction
  state. Record the revision and route. For a Fresh app, repeat the task after client navigation
  and a full reload. Check keyboard focus, activation, loading, empty results and recovery from an
  error. Inspect the narrowest supported width for clipping or horizontal scroll.
- **Both.** Compare desktop and phone at the same scale. Include the start, decision and result
  of the task, plus any affected dark theme. Keep visible differences in the evidence. Do not
  alter the page for a screenshot. Use sample accounts and omit personal data and credentials.
  Keep evidence local unless the user authorizes sharing it.
- If a frame, app or reference is inaccessible, name the missing evidence. Leave that part ungraded.
  Grade the running app separately even if the design already passed.

## Score each flow

Give 0 to 2 points per row. A missing or broken part earns 0. A usable part with a specific
weakness earns 1. A polished result that holds up across the required states earns 2.
Use fractional points for intermediate results. Give a visible reason for each deduction.

| Criterion | What to inspect |
| --- | --- |
| Hierarchy and type | Can you find the primary action and read labels, units and values without guessing? |
| Layout and density | Check alignment, spacing, wrapping, touch targets and how the layout changes on a phone. |
| Charts and data | Reconcile totals, denominators, units, baselines and time windows. Check zero, missing and extreme values. For a flow without charts, assess how clearly the content explains the next decision. |
| Task flow | Follow the primary action, feedback, permission checks and recovery. Distinguish observed behaviour from inferences. |
| Distinctive craft | Compare type, imagery, icons, colour, motion and component states with the reference and the product's purpose. |

A broken primary action, misleading value or inaccessible essential control blocks acceptance
regardless of score. Keep untested behaviour explicit.

## Run independent reviews

When the user requests two reviewers, give each the same evidence and brief in a fresh session.
Keep earlier scores, the other review and the desired verdict out of the brief. Respect the
user's choice of reviewers and sharing permissions. If a reviewer is unavailable, report that
gap. A self-review counts as one assessment only.

> Inspect the attached references and candidate screens. List the evidence you could open.
> Score each flow on the five criteria above. Show the five scores and their sum out of 10.
> Identify what to keep, the most consequential defects and the smallest changes that would
> resolve them. Cite each screen and state. Separate observations from assumptions.

## Revise and verify

1. Reproduce disputed findings. Fix incorrect data and blocked tasks first. Then address repeated
   layout issues in shared components or theme tokens before adjusting individual pages.
2. When edits are in scope, change the source, repeat the task and capture fresh evidence.
   For a critique only, stop after the findings and recommended fixes.
3. Regrade the changed flow and check adjacent screens for regressions. Every requested reviewer
   must reach the target on the same revision for each flow. Never average away a low score.
   If progress stalls, document the unresolved tradeoff or missing capability.
4. Report the revision, evidence links, per-reviewer scores, remaining blockers and what you tested.
   For example, 9.3 and 8.8 leaves a flow below a target of 9. Show the next correction.
