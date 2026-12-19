# Design system samples

The documentation design as files that open in a browser.
[`15-design-system.md`](../../15-design-system.md) explains the rules.

| File | Content |
| --- | --- |
| `design.css` | Fonts, tokens for light and dark, text styles and the two sides of a raised surface |
| `tokens.json` | 91 colours: token, short name, name in Figma, light and dark value |
| `icons.json` | 96 icons as SVG paths on a 24 px grid. Draw them with a stroke of 1.5 px on screen |
| `marks.json` | 22 marks and the NetScript mark, three paths each: face, left side, bottom side |
| `components.html` | 69 component families in all states, light and dark |
| `screens/` | 17 screens |
| `images/` | Pictures of the themes: screenshots of a small app in the shipped components |

Open a screen in a window of 1440 px for the desktop layout and 390 px for the phone layout. One button
at the bottom right switches the theme. The tablet layout is only in Figma.

The files are generated from the design, so sizes and colours are exact. The markup is a picture of the
page: it has no headings, landmarks or behaviour. Read the values from it and write the components new.

## Attributes

| Attribute | Meaning |
| --- | --- |
| `data-component`, `data-variant` | A component of the library and its state, as named in Figma |
| `data-slot` | Text or an icon that the page fills in |
| `data-icon`, `data-mark` | A key of `icons.json` or `marks.json` |
| `data-name` | The name of a layer in Figma |

## Screens

| File | Page type |
| --- | --- |
| `home.html` | Docs home |
| `quick.html` | Quickstart |
| `guide.html`, `missing.html`, `job.html`, `theme.html` | Guide |
| `create.html` | Theme builder |
| `concept.html` | Concept |
| `reference.html`, `cli.html` | Reference |
| `search-empty.html`, `search-word.html`, `search-error.html`, `search-none.html` | Search: before typing, results, an error message, nothing found |
| `phone-menu.html`, `phone-contents.html`, `phone-type.html` | Layers on a phone |

The benchmark page is in [`../benchmark-page/`](../benchmark-page/).
