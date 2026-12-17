# Independent review corrections on S4c-2

Local branch fix/fresh3-s4c2-review-local, starting at 2023088d6.
This work follows the initial independent evaluation. Review of the new range remains
separate. The dependency changes and README reference lock in 614601b47 are intact.
Revert dependent commits in reverse order before rolling back the atomic switch.

## Reproductions and repair

1. Standalone fresh() could not resolve the SDK. A Vite-only workers streams alias
   lost its JSR import. Both Redis imports pulled optional supports-color into Nitro.
   5fe41a3d0 indexes every initial graph, looks up aliased subtrees on demand, and
   invalidates edited importers in the Vite hot-update hook. It uses the exact Deno
   npm edge and package root before the router fallback. HTTP cache IDs include the
   origin. Only the explicitly configured JSR mirror gets the extra import permission.
   The graph fixture installs a loopback module, shuts the listener down, checks two
   scoped router versions, edits an alias and loads the new edge offline.
   NetScript preserves server CJS externals through both server environments. The
   runtime delegates absent optional packages back to Vite. Tests include missing
   optional require, near-match package names and client/server separation.
   Three existing client negative controls initially failed earlier on a frozen
   graph. Their exact server-only input is now installed before the build. Kept
   the refusal assertions and checked the frozen lock. Focused tests passed 36/36.
2. Before 4d7769b9d the generated README app built but changed its entrypoint lock.
   Its root fmt:check and lint both failed on generated .fresh companions. After
   switching to deps:verify and the frozen Vite command, the same app passed build,
   fmt:check, lint, check and a byte-for-byte lock check. The production exclusion
   gate tests formatting and lint after the final build. The mutation still fails.
   Preview with the native config loader served HTTP 200 and the Overview title.
   The initial ad hoc gate invocation had the mode and directory reversed. Stopped
   that command, removed only its own probe and reran with the correct arguments.
3. Snippet workspace and both release registry tests reproduced the stale peer
   assertions. 4d7769b9d keeps them exact at Vite 8.4.1 and Preact ^11.2.0.
   The expanded test selection passed 57 tests and 19 steps. S4c-3 will change
   the scoped runtime imports again. Preserve its final scope expectations.
4. Two focused tests failed before fbde089f7. Custom registrars now own the mount
   and can opt back in. Direct fragments get one document in both buffered and
   streamed responses, including a control that renders a complete document from
   a component. The focused server suites passed 30/30.
5. Full Fresh passed 384 tests and six steps. The runtime run initially failed
   just the external metadata renderer fixture (67/68) with a missing catalog.
   Catalog-only and metadata-only controls both rejected an incomplete lock.
   22bff18ad preinstalls the two linked imports in the disposable project from
   cache. Runtime tests now pass 68/68, including Chromium metadata checks.
   Member check, lint, formatting and publish dry runs passed. No publication.

At 22bff18ad16b9410fb6c91184cd6c90e7f853280 generated a new CLI README app,
installed its frozen reference, reran the design production probe and built direct,
aliased and Redis cases. Verified the SSR handler returned HTTP 200 for the Redis
constructor type, aliased basename and Overview page. The existing lock matched.
For the bare ioredis mapping, installed the modified scratch consumer once from cache
and verified that the second build and SSR probe also left that lock unchanged.

The nine canonical requests below ran at fbde089f7976b242084ed8886c210e1a3ed108fd.
Both head fields and all request digests verified. The subsequent change affects only
the metadata test and test helper. The original checkout's standalone documentation
diagnostics remain an open cross-entrypoint issue. Full S4c-3 plus S4d integration,
CLI runtime, independent review and hosted checks remain separate.

## Verified requests and transcript SHA-256

```text
assets-barrel PASS 0 865469acd703e4589d55f290da9808060b4d227670509db363567c78ff85f36d
cli-quality PASS 0 dea9ac7c68d1a99e81f32d7443fb92636402b42ac98cc208700f123946a15f01
deps-check PASS 0 fd52938277d7da4313d5e28ae0b1ae316542607223983c1f758ed0bffa7f82f0
emitted-samples PASS 0 7a12bbd77397e589387068c459291731e43b27df34dd0481a5c6f4dafe397b71
mcp-export-corpus PASS 0 38a066cd1d1f313620232be81f759bedf02462ff1f86fddd82cd53ea39cecc95
publish-assets PASS 0 8f2bfc37da334ebc78bfa5302bffe2dc39ef0f18b9d75cbffbd3ef22d2f925cb
quality-gate PASS 0 9842623ae821f5b210f34039a0c8f83b333696a764dd21e0b8c62dbd63ff5f13
scaffold-provider-boundary PASS 0 88ea686716fb36ca56184db22e7f0a5ba0d0523684c53982a89e3dc6644f0926
scaffold-versions PASS 0 19c9928759cd7b45c51c9edf9ee2fe7bd157bf6ad6f5e2707f822a42877a7138
53c5d2f56131fa503c1f69a64bd09842923bbb6cd9afb99f925d8e43b766ab2b  pins-red.log
9f32e0aacaae76c99623271774c809f59189d8bc6bd1d149a8aaeed30efc5ee4  pins-green.log
07e2a6907a34a71e516404790921e88b990729d0433aa13535dc2dc90456c6cd  graph-focused.log
a1d4e30e4032ba8fe7282b9011b348fd898d1a9bc1e25df5062c674842566cc2  graph-locked.log
a7847f6664154c689cac0afabc9ea258d81f1dac1c8f6603853e246f8aafee23  graph-verified.log
18782be8198c661e6c1d3ef5947977d4560756cc2e11a96ea4c3decbb38a1e0c  server-red.log
c39c0606fb6ebd87688f6d85fc34812d6d33b20d377c3e5858ca285de3f0f39f  server-green.log
0e0c053878737f84ddd0cd5a3c71319cd2e50d32ae459f26c91b9d3bb557693f  meta-seed.log
2123a0c1476164bedb6f1488aa21e10a6cee77d83aa571269fe7d7c74e19a970  meta-installed.log
cd81f6cc4adb0f66c5e54f2c281391f56739066dd9735eca08b27f483f412b68  meta-resolved.log
1ec8feaa3c983ddb5c5cc0295d06056daaa550e546c9032c138c39b6d44da956  repair/fresh-runtime-test.log
ebdcd56cb3211707f8136c06e87564fdcf167cd1e0fd8a238605dc36d570fb20  repair/fresh-test.log
b26d4fe0930d45c018f3061be81f2ba614663e2a6399c048c508ecc9c88ca23f  repair/fixture-test.log
52a77aa673a11c2328b17ff1eb07caf47b589ed34e4989af453eaa4e0a375acc  repair/fixture-publish-dry-run.log
red
0928ea199050de8300ba56d46b4f37fa14459725bacd95c95e5cb5632d25af31  direct.log
0f2c652c01c1caf294a847a8cd0871618c34a26c970125f83833ba1530b6925b  alias.log
eb1c8edf7af6bb733e99d815703bf1496950382c70c51e3ec72c6f23859763f6  redis.log
ae49011b4a4b9abb5e82046f0c76e6ac17ee961014aea71d5896f2f38b83e588  build.log
3c9221a7f2025626657d8593ed90119e9b5357540a0a6e2228152ae204fb3bd0  fmt:check.log
04f4d85c0b37420050079001a17354229b7da08295c61fe5aaee6231d72dc4e4  lint.log
green
036c32829d984d393f27ca120b0db519cdaa823cb28d9be40aeedea9f9f330fe  build.log
174f881452f10f5f02e72a1fab514b797a77d9c36d0284dee3400b29c33e2fe5  fmt:check.log
d6463a645a10ebdf86a298dced00fa901cdeba3d533c45154530ebd71d4dd416  lint.log
abcb747713f26f67b165e06c98ae3174dcd0e1c635b01e08441f78fb433d4a4a  check.log
a6c409e85c24cb06d97efeee461ca2a7f3ff583dc469e83c93ebc14b49b35fdf  preview.log
565bcbfda4ae5f3761aadc511ab7524c2f3240b2bebf78eddfd2878debe9b52a  design-actual.log
verify
50f553da294070b001947094d38b54cd12c5fd302614526dd518f612ac26399f  direct.log
50c73feaa3815f51eac66eadf04c79c642a4b0c2ca6ba5eedb1a50792fd5461d  alias.log
213c14b1cd26b055e40ed253f353b375fc9377af4bd85ff6cf19faad6a6931c2  redis.log
06a17ac0a0c077cabf8ae0f1d19f3433119fed704b673d4f907a33fc827b74ea  redis-mapped.log
b94e4858c5c2981801a0559aa81de40d5a2be1f3e7146285df04dc9961251921  design.log
122c1a09fc0a54eb0ad998f6a3ac47459e9f6679531b849d3e4421f6ee6d11ee  ssr.log
fe8bc284b0cb9202aa415893a0b01e77c112fa9a45093a9327bbde1e3640728f  ssr-mapped.log
```
