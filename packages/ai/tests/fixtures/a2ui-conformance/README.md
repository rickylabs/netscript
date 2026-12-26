# A2UI conformance cases

Cases of the A2UI project that describe v1.0, copied from `conformance/` of
[a2ui-project/a2ui](https://github.com/a2ui-project/a2ui) at commit
`c2e13e5a6018f0a4305a808212bcfe155e8262e0`. Copyright 2024 Google LLC, licensed under the Apache
License, Version 2.0.

| File                                               | Source                                    |
| -------------------------------------------------- | ----------------------------------------- |
| `express-compile.json`                             | `agent/express/compiler.yaml`             |
| `express-decompile.json`                           | `agent/express/decompiler.yaml`           |
| `express-stream.json`                              | `agent/express/response_streaming.yaml`   |
| `elemental-compile.json`, `elemental-decompile.json` | `agent/elemental/compiler.yaml`           |
| `catalogs.json`                                    | `test_data/catalogs/*_catalog_v1_0.json`  |

Changes from the source: YAML became JSON, cases for earlier protocol versions and the descriptions
were removed, and the catalogs lost their `anyComponent` and `anyFunction` unions. The names, inputs
and expected results are unchanged. `load.ts` turns a catalog into an `A2uiCatalogDefinition`.
