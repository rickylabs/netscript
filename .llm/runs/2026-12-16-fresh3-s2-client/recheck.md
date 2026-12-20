# S2 follow-up after the integrated runtime review

The S3 stack between `bcc769980` and `bdfa70f6d` left the runtime unchanged.
Two further implementation commits correct the failures reproduced by the S2
review on `7a7710c25`. Retain the S2 renderer together with S1b.

- `456383b07` keeps the fallback checkpoint when a second sibling suspends
  in the same pass. Preact's synchronous error callback marks a failed retry
  for rollback even when Preact omits the fallback. Separate sibling islands
  still receive distinct indices and abandoned props stay out of the boot data.
- `7e89f53e0` restores the intercepted document on missing fragment navigations
  and Back to a removed region. A POST redirect to the same resource with a
  fragment creates a GET history entry and fetches the result once. A listener
  on the document receives the terminal state even when the form was replaced.

## Controls and scope

Before the fixes, two streaming cases omitted fallback props or retained
abandoned props. The browser controls timed out waiting for the plain page
and the new comment. The detached form test initially lacked a GET handler.
After correcting the fixture, it reproduced the missing completion event.
All five cases passed with the fixes. The fragment test also covers Back to
a removed region. The browser asserted a single keyed POST and one unkeyed GET.

Deno 2.9.8, implementation `7e89f53e05358498a786a0dfb4ee39241d72fff6`.
The frozen runtime suite passed 65 tests. The five explicit browser files
passed 27 tests with Chrome for Testing 159. Member check, lint, formatting,
combined doc lint and publish dry run passed. Both doc modes still report
23 references in isolation. All 11 public entrypoints lint clean together.
No shared dependency, lock or CLI changes. No live package publication.

## Verified request hashes

- `quality-gate`  `bddc29b6a255ad49b5925d184c0ba0f3832603fd50ac13ca2486011c51d99d25`
- `assets-barrel`  `172689e17815e48b09f2bb29456256268eb31cdfcb25e5af40c0a1677bfd48c0`
- `deps-check`  `59607535fad82f10d7dbd8464e3f8f3db37e73fae3247c572c5b7d8de0c174f9`
- `mcp-export-corpus`  `1bb5fd455077d841988a5d6d33d9261c711e804d66e82eb3f56814ce91fd4d5f`
- `doc-lint`  `49878f5e2badd35290f56afc0310332c0de859ab04d9da86534fe65f85442afe`
