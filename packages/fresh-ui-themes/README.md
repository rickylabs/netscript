# @netscript/fresh-ui-themes

[![JSR](https://jsr.io/badges/@netscript/fresh-ui-themes)](https://jsr.io/@netscript/fresh-ui-themes)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Theme presets, the generated token catalog and theme documentation for the NetScript Fresh UI
copy registry, shipped as exact file bytes the CLI copies into your app.**

Theme data is most of the Fresh UI registry's weight: 24 preset stylesheets with their metadata,
the generated three-tier token catalog, and a `DESIGN.md` and `SKILL.md` for every theme. Shipping
it as its own package keeps both `@netscript/fresh-ui` and this package under the JSR publish size
limit. `@netscript/fresh-ui` depends on this package and merges its content into the
`FRESH_UI_REGISTRY_CONTENT` lookup, so `netscript ui:*` commands and the MCP registry tools read one
map and need no changes.

## Why teams use it

- **Exact copy bytes**: every value is the byte-identical source file a theme item copies, so a
  copied preset matches the registry release it came from.
- **One key space**: keys are paths relative to the `@netscript/fresh-ui` package root, the same
  keys `FRESH_UI_REGISTRY_CONTENT` uses, so either lookup finds the same file.
- **Read themes without components**: design tooling and agents can read preset CSS, token
  sources or theme specifications without loading the component registry.
- **No runtime dependencies**: the package is one generated data module and one entrypoint.

## Architecture

```mermaid
flowchart LR
    A["packages/fresh-ui/tokens/v2<br/>authored DTCG documents · resolver"] -- "deno task tokens:build<br/>(Style Dictionary)" --> S["packages/fresh-ui/registry/theme<br/>presets · tokens.json"]
    D["docs/design-system/themes · token-presets"] --> C
    S -- "deno task gen:assets-barrel" --> C["themes.generated.ts<br/>(gzip carrier)"]
    C --> T["@netscript/fresh-ui-themes<br/>FRESH_UI_THEME_REGISTRY_CONTENT"]
    T --> R["@netscript/fresh-ui/registry<br/>FRESH_UI_REGISTRY_CONTENT"]
    R --> CLI["netscript ui:add theme-*"]
```

Nothing in this package is authored by hand. The canonical token source is the set of DTCG 2025.10
documents and the resolver in `packages/fresh-ui/tokens/v2/`, which `@netscript/fresh-ui/tokens`
also embeds. `deno task tokens:build` (run in `packages/fresh-ui`) compiles them through Style
Dictionary into the preset stylesheets and the `registry/theme/tokens.json` catalog. Then
`deno task gen:assets-barrel` (run from the repository root) packs those outputs and the theme
documentation into the carrier. To change a token, edit `tokens/v2/` and rebuild; never edit
`tokens.json` or the carrier.

## Install

```bash
deno add jsr:@netscript/fresh-ui-themes@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line. Apps that use `@netscript/fresh-ui` already receive this package as a
dependency.

## Quick example

```typescript
import { FRESH_UI_THEME_REGISTRY_CONTENT } from '@netscript/fresh-ui-themes';

// Preset stylesheets are keyed by their path inside @netscript/fresh-ui.
const utility = FRESH_UI_THEME_REGISTRY_CONTENT['registry/theme/presets/studio-utility.css'];

// Theme specifications keep their repository path, relative to the fresh-ui package root.
const presets = Object.keys(FRESH_UI_THEME_REGISTRY_CONTENT)
  .filter((path) => path.startsWith('registry/theme/presets/') && path.endsWith('.css'));

console.log(presets.length, utility?.length);
```

### Pair each preset with its metadata

Every preset stylesheet has a metadata file beside it. Design tooling can list the presets with
their density without loading the component registry:

```typescript
import { FRESH_UI_THEME_REGISTRY_CONTENT } from '@netscript/fresh-ui-themes';

interface PresetMetadata {
  readonly id: string;
  readonly density: string;
}

const presets = Object.entries(FRESH_UI_THEME_REGISTRY_CONTENT)
  .filter(([path]) => path.startsWith('registry/theme/presets/') && path.endsWith('.json'))
  .map(([, json]): PresetMetadata => JSON.parse(json))
  .map(({ id, density }) => ({
    id,
    density,
    css: FRESH_UI_THEME_REGISTRY_CONTENT[`registry/theme/presets/${id}.css`],
  }));

for (const preset of presets) console.log(preset.id, preset.density, preset.css?.length);
```

## Public surface

One entrypoint, one symbol: `FRESH_UI_THEME_REGISTRY_CONTENT`, a read-only map from
fresh-ui-relative source path to exact file content. It holds:

| Keys                                         | Content                                         |
| -------------------------------------------- | ----------------------------------------------- |
| `registry/theme/presets/*.css` / `*.json`    | Preset stylesheets, metadata and chart settings |
| `registry/theme/tokens.json`                 | The generated token catalog (build output)      |
| `../../docs/design-system/themes/**`         | Each theme's `DESIGN.md` and `SKILL.md`         |
| `../../docs/design-system/token-presets/**`  | Token-only preset specifications                |

Core theme files (`styles.css`, `theme-bridge.css`, `tokens.css`, `fonts.json`,
`theme-preset.json`) stay in `@netscript/fresh-ui`.

## Permissions

Requires no Deno permissions. The package exports embedded data decoded in memory with the standard
`DecompressionStream` API.

## Docs

- **Reference**:
  [rickylabs.github.io/netscript/reference/fresh-ui-themes/](https://rickylabs.github.io/netscript/reference/fresh-ui-themes/)
- **Fresh UI reference** (the registry that merges this content):
  [rickylabs.github.io/netscript/reference/fresh-ui/](https://rickylabs.github.io/netscript/reference/fresh-ui/)
- **Design system architecture**:
  [docs/design-system/ARCHITECTURE.md](https://github.com/rickylabs/netscript/blob/main/docs/design-system/ARCHITECTURE.md)
- **API docs on JSR**:
  [jsr.io/@netscript/fresh-ui-themes/doc](https://jsr.io/@netscript/fresh-ui-themes/doc)

## Compatibility

Pure data with no imports. Runs on Deno 2+ and in any modern browser; decoding uses the standard
`DecompressionStream`.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.
