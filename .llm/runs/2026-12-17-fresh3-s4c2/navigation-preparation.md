# Local navigation preparation for S4d

The dependency for final integration is S4c-3. This is a separate preparation branch on
2023088d6. Replay only after the catalog and compatibility cleanup. Do not publish this tip.

- 0cecbda1c moves the public coordinator to committed Navigation API entries, with popstate
  fallback, document-scoped listeners and reference counting. The runtime owns finite body
  drains and ordering. The observer gets a completion promise and leaves fetch, history and
  unhandled rejection handling alone. Page GET redirects adopt the final URL on the active
  entry. Region redirects leave the visible route intact.
- ae9832b98 refreshes the export corpus. The old A/B/A browser case failed on the missing
  push event. The added lifecycle case separately caught the wrong URL after a redirected
  GET. Both now pass, including history, pending disposal and native method checks.
- At ae9832b98 both member check, lint and formatting tasks passed. The suites passed 382
  Fresh tests (six steps), 66 runtime tests, 12 Fresh and 27 runtime browser tests. The Fresh
  browser receipt has the exact invocation. Browser-only LD_LIBRARY_PATH initially prevented
  the restricted generator subprocess, then corpus and quality passed in the normal environment.
  The local Chrome process used the test environment's sandbox exception.
- 5a9fd62e5 adds reference coverage across 11 entrypoints, navigation, forms and prefetch
  guidance. Links (78 pages), exports, 15 drift tests, the 36 standard snippets and four
  focused guide snippets passed. Running the TSX under the repository root used React and
  isolated declarations. A partial checkout-linked fixture also missed the JSX runtime in
  KeyedPartial. The supported check used the real generated local app and frozen README
  reference. All four examples type-checked, the page rendered the Order 42 title, header
  and collection location, and the lock was unchanged. An in-process request probe checked
  two simultaneous stores and the HTTP 400 response when no store is supplied.

Remaining work includes the generated local and packed HTTP JSR resolver browser cases,
retirement of the temporary Preact harness, manual carrier regeneration after the preview
generator update, independent evaluation and integrated scaffold.runtime. Keep the original
fixture assertion. Roll back by dropping these preparation commits together before integration.

## Gate request hashes at ae9832b98 and direct transcript SHA-256

```text
nav-retry-mcp-export-corpus.json PASS 0 e70f700da58c3fe768ef20bd6b50683a0a7cc0747f6836ea64d6e04ae1c4defe
nav-fresh-browser.json PASS 0 88664777bf4162281aa36a0887e9e8da4b752c324596773b2b9a0d9e52df7cf0
nav-mcp-export-corpus.json FAIL 1 720a2068306d3529cc01b162fbc8f3c3b291d77d79fb80ed1b237e5474f93df6
nav-retry-quality-gate.json PASS 0 ce09f02c7540e7b52f8fed6572dd77e8c980b1bd0b1eb009886bcb210a32aaf0
fafd022bfad921d860f5fcae69968836d0f5432115fcf44c8e6dffd0ba198fff  nav-red.log
bca2c51346723349ebffe70c801d7aac9b029a60f84ca3cbd7337b5ac2a986c8  lifecycle-red.log
28464a0b0f04c2fb975d474be4acb705d15460a61729120e3d600bc83f5eb430  nav-full.log
92204eea7cd9eb4e14685b03593b9deec85507ec14b7db16eea8cfcace63cad5  nav-fresh-check.log
0d2e17aa883243810667c2c44386fbd2e7bb15049b8b3da4b9ac27bbd8687b10  nav-fresh-lint.log
6f6a5c2d8c19442d4f4b600cc3952318014448de3f9cd6a3543a45b737e97065  nav-fresh-fmt-check.log
d88b6d4a14a12349487f08b2c2e1aa84108b9b370c455da74e7369690efdc8b0  nav-fresh-test.log
8f7d90d79bbd08b2128c5bd6efe89c46cb245044c980a178b194db28f2d34103  nav-fresh-runtime-check.log
2517b193ea7d2553d0a10b0d62bd3c6687d1fe02208f180ed7f6a61cdd5ba34a  nav-fresh-runtime-lint.log
4f29ce56328c7c159376f1673d90de5d9d4b4d0454033be89d641095a1fafebf  nav-fresh-runtime-fmt-check.log
ebb689945fd3b4c9c3d3e4ff8553a685637702ffbbbd7f787e68ab46e841f353  nav-fresh-runtime-test.log
b61d71b59f087a44e8191177d32cabe45712cc145b08033092d6a93a389a803d  nav-runtime-browsers.log
d929bea93fbc206b9a9a84a76fdd82237cbd91f82ec8ae4d3e15cab9f2a95eae  docs-exports.log
5779f71d7593b01b2999f6d657ddd85401cd77ce243d93957cde3aa14582bad7  docs-links.log
03c614a64d51c39e504176c64027ca62b09b1169fd2f346998a11b119c4b3320  docs-snippets.log
5fbdf7b0b2012c51ad97a26c05533f73f812835c69bcc558696a2d2b20b57883  drift-unit.log
fbc497734e8a41469a7d34784e2a69b1b0192d36273fadd8dfa6ff9bb2bdcdfe  examples.log
2ddda739c99ebc15b4ea61534ef0b4e578896bfeefbd3d4621c395d5da782182  example-run.log
e7d00500401a56aee4bc01b4615fa2f5443fb9fd1b4d41177c2bc6b5e2560481  examples-scaffold-check.log
65da3f1b9a156cc59631dfa0dafc715a7b5032a58d0ef514bd4c592f5c6cb137  examples-scaffold-run.log
```
