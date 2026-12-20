# S4c-2 local integration on the reviewed foundation

The original worklog, gate results and drift notes in this folder describe the source
checkout only. The following integration evidence supersedes their base, path count and
lock digests for the coordinator's checkout.

- Baseline 58a485e18a5f56cf8465bc614b482b806b17aac1. Implementation
  614601b47743fe0a6832449e4e4fb7d31ee97790 is one 86-path cutover. Commit
  2023088d6a841256fe6bb6d0840791192ea8baee carries the three original evidence files.
- The accepted source was ea6adb17ddf7ae39446fece6d134ce2a3af58eb4 on 980d6a1a1.
  SHA-256 of its binary diff is 59f3b60b7d40b989d7ad187e88d8ed8b62572ce9ea4d172ff412268ef592d5e9.
  Neither exploratory candidate is in this range. The merge retained the historical
  zod@^4.6.5 specifier and the Fresh server self-import correction.
- The only change to the automatic integration result was the new README reference lock.
  The old file failed a frozen install. Regenerated it with deps:refresh:readme-lock in the
  same atomic commit. The app resolves Preact 11.3.0 and renderer 6.8.4 within the ranges.
  Root and Fresh UI resolve 11.2.0 and 6.8.3. All three use Vite 8.4.1.
- At 2023088d6 all four frozen references, clean clone README check, release preflight
  and 27 focused tests including the disposable coordinated bump passed. The four gate
  requests below match both head fields. The independent evaluation requested changes
  to server dependencies, generated output, tests, graph resolution and build tasks.
  No integration clearance. Reverse dependent changes before reverting 614601b47 as a unit.

## Lock hashes, gate request hashes and direct transcript SHA-256

```text
8e493c5ce4eddb54533b6f2b6cab48c12a96b7e1f5ddb74471b455b97a4f798f  deno.lock
e6776ec76b9d2869b4682f1421778dd7c8c446736b8bca5716f18cf68d49be8f  packages/fresh-ui/deno.lock
7630d3629eea30f57245de53497cbde4ab7514d7cf44b02d279ae0f34f51a6c6  packages/cli/e2e/fixtures/clean-clone-readme/deno.lock
86cf6a66d4fbef3b8f8fc9b12ef466d62891b28a9f5ce8dd52cbe5361ecf86de  packages/cli/e2e/fixtures/desktop-native/deno.lock
ccf6dc32944469b6e0aada72154ea1b844d703ba284432f23bb35c93708c26dd  resources/examples/expo-streams/deno.lock
mcp-export-corpus.json PASS 0 389e6ef5c73bf06866ee6146036c6abd359f0d8021b902f333e54287eee3b904
quality-gate.json PASS 0 5afef9042f070bd7a165be22b3f4e92b2485fa862bdd8991649e4ebe49a3de18
assets-barrel.json PASS 0 720e6ef059338b78b51aa99792c186f9477e891c8dbaa788f6f9de3aa68562f6
deps-check.json PASS 0 3d84b2396cd24e93ce5bce22c62222e079281373407103f39bac3e291e80a071
38e5f0d75bee996591ef475055fbeb88535255217b4bea0191a8bd8f88c62c8c  lock-before.log
10216eeb34a3544c7009e15416e79c92590729a59162e88102029453c069f202  refresh.log
6a4d406ac1bdd421b02b9fa16f72d68ef48a9182b804847c007e7ba0d4764261  locks.log
147960f119c9962ee4e6d77c720bd2b932570c75f0f9ff5a3c5f6d9c0f0f4bb6  clean-clone.log
71bb294d8549861c80364cdc1b66ba9b8c12701f6717de0878f0efe131a86a72  reference-tests.log
1aa81de338e3c45f8ee9f17d7a7503709f4d754e5bf4773433a3f42bce3eaf1f  preflight.log
```
