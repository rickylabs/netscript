# Diagram sources (`_diagrams/`)

A diagram of the documentation has one source, a Mermaid file, and three committed files that
`render.ts` draws from it with our own engine in `apps/docs/content/diagrams/`. Lume ignores this
folder.

| File | Who reads it |
| --- | --- |
| `_diagrams/<name>.mmd` | You. The Markdown twin of a page carries it as well. |
| `_diagrams/figures/<name>.html` | The page: a drawing for each column width, and the same content as a list. |
| `assets/diagrams/<name>.svg` | Everything that needs one picture. It has its own light and dark colours. |
| `assets/diagrams/<name>.json` | The full-screen view, which loads it when a reader opens the figure. |

## Add or change a diagram

1. Write `_diagrams/<name>.mmd`.
2. Run `deno task diagrams:render` in `docs/site` and commit the result.
3. Show it on a page:

   ```
   {{ comp.diagram({
        src: "/assets/diagrams/<name>.svg",
        alt: "The same facts in words, for a screen reader",
        caption: "What the reader learns from the figure"
      }) }}
   ```

   Leave the caption out when it would repeat the text above the figure. A page shows a diagram once.

`deno task diagrams:check` fails when a committed file is not what its source gives. The documentation
build fails when a page names a figure that is missing. Neither needs a browser or a network.

The style sheets `docs/site/styles/diagram.css` and `apps/docs/landing/styles/tokens.css` are part of
the SVG files, so render again after a change there.

## What the source can say

`flowchart`, `sequenceDiagram`, `stateDiagram-v2` and `erDiagram` work. The first line after the kind
is `accTitle:`, the name of the figure in the full-screen view.

The shape of a node says what it is:

| Mermaid | Drawn as | Meaning |
| --- | --- | --- |
| `name(["Worker"])` | dark round body | It runs |
| `name[("Queue")]` | gray round body | It keeps data |
| `name["Contract"]` | sheet with corners | It is written or received |
| `name{"Adapter"}` | outline | It checks or chooses |
| `name["Browser"]:::outside` | words alone | It is not part of the system |

Add `:::strong` to the one part that the page is about. A line in `<code>` is set as code, and the
lines after the first are details. A `subgraph` is a group, `-->` is a call and `-.->` a dotted line.
