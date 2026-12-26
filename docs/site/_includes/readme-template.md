<!--
  NetScript standardized README template (F-25 / F-9).

  Every publishable unit's README.md MUST follow this shape. It is enforced by
  the F-25 conformance checker:

      deno task docs:readme:check
      .llm/tools/validation/check-readme-standard.ts

  Required sections (exact rules the checker enforces for publishable units):
    1. H1 title `# @netscript/<pkg>` matching sibling `deno.json` `name`.
    2. Opening tagline directly under H1: <= 250 UTF-8 bytes and <= 60 words.
    3. `## Install` containing `deno add jsr:@netscript/<pkg>` with no
       hardcoded numeric version pin.
    4. `## Quick example` (or `## Quick start`) containing at least one closed
       fenced code block (` ```ts ... ``` `) that compiles under
       `deno task docs:readme-fences`.
    5. `## Permissions` (or `## Required permissions`) declaring required Deno
       permissions or explicitly stating none are required (F-9).
    6. `## Docs` (or `## Documentation`) with at least one Markdown link to
       published documentation and zero raw `docs/site/` paths.
    7. Zero bare `#NNN` issue leaks in prose, zero malformed GFM pipe tables,
       and zero broken relative file links.

  Replace every <placeholder> below. Do not leave the angle-bracket tokens in
  a shipped README.
-->

# @netscript/<pkg>

<One-line purpose: what this unit does, in a single sentence under 250 bytes.>

## Install

```sh
deno add jsr:@netscript/<pkg>
```

## Quick example

```ts
import { <symbol> } from '@netscript/<pkg>';

// <minimal runnable example showing the primary entry point>
```

## Permissions

<Declare required Deno permissions (e.g. `--allow-env`, `--allow-net`), or state that no runtime permissions are required.>

## Docs

- [API reference](https://rickylabs.github.io/netscript/reference/<pkg>/)
- [Concepts & guides](https://rickylabs.github.io/netscript/)
