# 13. Craft list for the documentation design

> [!NOTE]
> [RFC 0028](../../../rfcs/0028-fresh3-docs-platform-and-architecture.md) (#3192) supersedes the
> commitments to rewrite the documentation in `docs/content/`. This list preserves the research and
> historical measurements.

Forty improvements, each with a condition that a person or a script can check.

| State        | Meaning                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| Designed     | In the [design system](./15-design-system.md) and the samples. The build still has to pass the condition |
| Step 2 to 10 | Part of that step in the [build plan](./16-docs-engine-plan.md)                                          |
| Replaced     | Another design covers it                                                                                 |
| Later        | After the switch to the new site                                                                         |

Evidence comes from the [UX study](./11-ux-study.md) and the [content study](./12-content-study.md).

## The eight most important

| # | Improvement                                      | Why it comes first                                       | State    |
| - | ------------------------------------------------ | -------------------------------------------------------- | -------- |
| 1 | Shorten compiler types at build time             | Without it, pointing at a name shows up to 338 lines     | Designed |
| 2 | Put captions and short notes in the right margin | The column is empty on concept and reference pages       | Designed |
| 3 | Let the text drive the drawing                   | It makes the figures explain instead of decorate         | Designed |
| 4 | Break it and fix it on every guide               | The strongest proof that types protect the reader        | Designed |
| 5 | Recovery text beside every check                 | Today it is about 790 words away                         | Designed |
| 6 | A scripted search test on every build            | Exact symbols reach the reference first in 4 of 15 cases | Step 5   |
| 7 | A dark theme with its own character              | It is correct today, but close to many other dark sites  | Designed |
| 8 | A test with five to eight developers             | No reader has used the new pages yet                     | Step 10  |

## Depth and identity

| #  | Improvement                                                                     | Done when                                                         | State    |
| -- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------- |
| 9  | Cards in dark mode use outlined sides, like the dark logo                       | A dark card is recognisable without the logo on the page          | Designed |
| 10 | Sides snap to whole device pixels at 125 and 150 percent zoom                   | No blurred side at 100, 125, 150 and 200 percent                  | Step 2   |
| 11 | Marks on cards grow from 40 to 48 px                                            | Every mark is named correctly by someone who has not seen the set | Designed |
| 12 | The order band on the home page reacts: a face lifts and shows its line of code | The response tabs replaced the band                               | Replaced |
| 13 | A drawn footer that closes the page with the same solid as the band             | The footer is not a plain link grid                               | Designed |
| 14 | Share images and release art in the drawn style                                 | One template, filled from the page title                          | Designed |
| 15 | The other themes rebuilt on the same depth rules                                | Each theme passes the same contrast and state checks              | Later    |

## Type

| #  | Improvement                                                 | Done when                                                                                           | State    |
| -- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------- |
| 16 | Tracking set per size, from tight at 64 px to zero at 17 px | One value per text style, none set by hand                                                          | Designed |
| 17 | A code font with a medium weight and an italic              | Comments and emphasis differ by shape as well as colour. Fragment Mono has one weight and an italic | Later    |
| 18 | Inline code matched to the height of the text around it     | Line spacing is identical with and without inline code                                              | Step 2   |
| 19 | Balanced headings and no single last words                  | Checked at 390, 1024 and 1440 px                                                                    | Step 3   |

## Icons and motion

| #  | Improvement                                                                              | Done when                                                                      | State    |
| -- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------- |
| 20 | Redraw the icons that still look standard: bell, shield, bolt, cloud, chat, plug, thumbs | They use 45 degree cuts and square joints like the rest                        | Designed |
| 21 | A separate 16 px drawing for small sizes                                                 | No stroke falls between pixels                                                 | Designed |
| 22 | Icons that change shape: copy to check, menu to close, light to dark                     | 180 ms, and an instant swap with reduced motion                                | Designed |
| 23 | Marks rise under the pointer, and the drawings show what each part does                  | The job drawing retries, the workflow drawing undoes steps, the queue moves up | Designed |
| 24 | A card opens into its page, and the type pane moves to its new home                      | Uses the browser's own transition, with no extra script before it is needed    | Step 3   |

## Code

| #  | Improvement                                                       | Done when                                          | State    |
| -- | ----------------------------------------------------------------- | -------------------------------------------------- | -------- |
| 25 | Jump to a definition in another file without leaving the page     | Works for every local name in a guide              | Designed |
| 26 | Highlight the lines that changed when the reader switches version | Uses the real source of both versions              | Designed |
| 27 | Long lines are broken for phones before publishing                | No shell block scrolls sideways at 390 px          | Designed |
| 28 | Copy leaves out prompts and output                                | Pasting a copied block runs                        | Step 4   |
| 29 | Each guide shows the version and date of its last successful run  | The date comes from the check, not from the author | Designed |

## Search

| #  | Improvement                                                       | Done when                           | State    |
| -- | ----------------------------------------------------------------- | ----------------------------------- | -------- |
| 30 | Paste a full error message and get its page                       | The 50 most common messages resolve | Designed |
| 31 | Recent pages, and results that work offline after the first visit | Tested with the network off         | Step 5   |

## Diagrams and charts

| #  | Improvement                                                           | Done when                                                  | State    |
| -- | --------------------------------------------------------------------- | ---------------------------------------------------------- | -------- |
| 32 | Mermaid text is drawn with NetScript shapes by the docs build         | Authors write Mermaid; readers never see its default style | Designed |
| 33 | Long diagrams become a readable list on phones                        | The smallest label is 12 px                                | Designed |
| 34 | Traces and timelines use data recorded from the example app           | Every number can be reproduced                             | Designed |
| 35 | Every chart has a table view, keyboard access and a link to its state | Checked with a screen reader                               | Designed |

## Proof and upkeep

| #  | Improvement                                                                         | Done when                                              | State    |
| -- | ----------------------------------------------------------------------------------- | ------------------------------------------------------ | -------- |
| 36 | Loading, empty, failed and offline states for search, the explorer and live figures | Each has a design in both themes                       | Designed |
| 37 | Image tests for every component, in both themes and at three widths                 | A changed pixel needs a decision                       | Step 2   |
| 38 | Contrast, touch size and script budget checked on every build                       | The build fails above 40 KB or at a target under 24 px | Step 3   |
| 39 | Figma components linked to their code                                               | A designer can open the source from the component      | Step 2   |
| 40 | Print and high-contrast versions of depth                                           | Cards keep a visible edge in both                      | Designed |
