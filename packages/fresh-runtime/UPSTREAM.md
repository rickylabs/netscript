# Upstream baseline

RFC 0017 fixes the comparison point at
[`@frsh/fresh@3.0.0-alpha.202610031718`](https://registry.npmjs.org/@frsh/fresh/-/fresh-3.0.0-alpha.202610031718.tgz).
The npm tarball has SHA-1 `a4be7d67f3d2cb7c0bce41d193372c543e361642` and integrity

```text
sha512-0rPflVXbtmTYGBmGdZKf5ob8Oi4ZjCyS3pVnCBPmmiDI/ZLGZmwiZ3/fUjebrIVZ1gkRVEwb42zCMUBT8u9t2w==
```

Use the archive for comparison only. NetScript owns this package and its lifecycle. No upstream
Fresh npm package is needed at runtime.

## Attribution

[Third-party notices](./THIRD_PARTY_NOTICES.md) preserves the following files in order.

| Source | File | Applies to |
| --- | --- | --- |
| Fresh alpha | `LICENSE` | Server types, HTTP errors and kernel |
| Fresh alpha | `dist/vendor/devalue/LICENSE` | Vendored devalue serializer |
| [Preact 11.2.0](https://registry.npmjs.org/preact/-/preact-11.2.0.tgz) | `LICENSE` | Property setter port in Fresh's `dist/client/islands.js` |

The notice test verifies each file's SHA-256 inside the packed package. Preserve line breaks,
punctuation and links exactly. Carry the same notices into both standalone output locations when
the Nitro preset ships.

## Patch ledger

| Slice | Upstream reference | NetScript change |
| --- | --- | --- |
| S1a | `dist/server/types.d.ts`, `dist/server/errors.js` | Define request, handler and page contracts, add typed `createDefine` helpers and layout switches, and expose status-bearing errors. |

## Updating the baseline

Review each upstream fix against the pinned archive. Port only the relevant change and record
the source revision, affected modules, rationale and regression test in this ledger. Check for
new licenses and compare notice bytes before updating their hashes. Changing the baseline requires
an explicit review of the upstream delta, public API, dependency graph and runtime tests.
