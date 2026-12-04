---
layout: layouts/base.vto
title: "@netscript/fresh-ui-themes"
---

# `@netscript/fresh-ui-themes`

Theme presets, the DTCG token source and theme documentation for the Fresh UI copy registry. The
package holds exact file bytes; [`@netscript/fresh-ui`](/reference/fresh-ui/) merges them into its
`FRESH_UI_REGISTRY_CONTENT` lookup, so `netscript ui:*` commands and the MCP registry tools read one
map. Import this package directly only to read theme bytes without the component registry.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/fresh-ui-themes` | `./mod.ts` | [Theme content](#theme-content). The package has no other entrypoints. |

## Theme content

| Symbol | Kind | Description |
| --- | --- | --- |
| `FRESH_UI_THEME_REGISTRY_CONTENT` | const | Read-only map from source path to exact file content. Keys are relative to the `@netscript/fresh-ui` package root, the same keys `FRESH_UI_REGISTRY_CONTENT` uses. |

The map holds these files:

| Keys | Content |
| --- | --- |
| `registry/theme/presets/*.css`, `registry/theme/presets/*.json` | Preset stylesheets and their resolved metadata |
| `registry/theme/tokens.json` | The three-tier DTCG token source |
| `../../docs/design-system/themes/**` | Each theme's `DESIGN.md` and `SKILL.md` |
| `../../docs/design-system/token-presets/**` | Token-only preset specifications |

The core theme files (`styles.css`, `theme-bridge.css`, `tokens.css`, `fonts.json`,
`theme-preset.json`) ship in `@netscript/fresh-ui`.

```ts
import { FRESH_UI_THEME_REGISTRY_CONTENT } from '@netscript/fresh-ui-themes';

const utility = FRESH_UI_THEME_REGISTRY_CONTENT['registry/theme/presets/studio-utility.css'];
const presets = Object.keys(FRESH_UI_THEME_REGISTRY_CONTENT)
  .filter((path) => path.startsWith('registry/theme/presets/') && path.endsWith('.css'));
console.log(presets.length, utility?.length);
```

The content is generated from the repository sources by `deno task gen:assets-barrel`; the carrier
is never edited by hand.
