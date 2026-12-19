# Mermaid diagrams in the NetScript style

Reads Mermaid text during the docs build and draws it as SVG with the shapes, fonts and colours of the
documentation. Nothing runs in the browser.

```sh
deno task draw    # writes diagrams.html: five examples at three widths, in light and dark
deno task test    # ten tests, one of them on every diagram of the current docs
```

## Supported Mermaid

| Type | Syntax |
| --- | --- |
| `flowchart` | Direction, boxes `[ ]`, stores `[( )]`, questions `{ }`, `subgraph`, labels, dotted arrows |
| `stateDiagram-v2` | States, start and end, labels |
| `sequenceDiagram` | Participants, calls `->>`, replies `-->>` |
| `erDiagram` | Tables, columns with keys, relations |

The first line of a label is the title, and text after `<br/>` is smaller. `:::strong` draws one box in
orange. Other Mermaid syntax stops the build with the line that it does not know.

## How it works

1. `parse.ts` reads the source into nodes, edges and groups.
2. `flow.ts` and `model.ts` ask [ELK](https://github.com/kieler/elkjs) for positions and right-angled
   routes. `sequence.ts` places its own.
3. `shapes.ts` turns the positions into surfaces with sides, inner edges and 45 degree corners.
4. `svg.ts` writes SVG. Colours are CSS variables, so one drawing serves both themes.

`fit(diagram, width)` draws at full size in the direction of the source, then in the other direction.
If neither fits, it returns nothing and the page shows the list from `toSteps(diagram)`. Text never
shrinks. The page writes the list for every diagram, and screen readers use it at every width.

## Limits

- Text widths come from a table of Host Grotesk. Characters outside Latin use an average width.
- The 16 diagrams of the current docs all parse. At the article width of 744 px, 8 of them do not fit
  and would show as a list. They can use the full width of 1128 px.
- Layout takes 5 to 40 ms per diagram at build time. ELK is 1.6 MB and never reaches the reader.
