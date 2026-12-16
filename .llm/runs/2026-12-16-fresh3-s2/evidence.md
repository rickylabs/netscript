# S2 executable evidence

These runs used Deno 2.9.8 on Linux x86_64 and commit `86669793101d4b2ff1ce6b7fec2d0b925f20d638`.
Run from the repository root. The browser driver uses an isolated Playwright Core 1.63.0
process with Chromium 153.0.8010.12. Each of the eight commands exited 0.

## render-single-pass_test.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/render-single-pass_test.ts
```

```text
Check packages/fresh-runtime/tests/render-single-pass_test.ts
running 4 tests from ./packages/fresh-runtime/tests/render-single-pass_test.ts
one Preact renderer pass with a nonempty children shell and a synchronous head ... ok (9ms)
one Preact renderer pass with a nonempty Component shell and a synchronous head ... ok (431µs)
query fallback requires positive same-origin fetch metadata and varies with the header ... ok (2ms)
withMeta renderer reaches the first head and late Suspense metadata reconciles once in Chromium ... ok (2s)

ok | 4 passed | 0 failed (2s)
```

## streaming-concurrency_test.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/streaming-concurrency_test.ts
```

```text
Check packages/fresh-runtime/tests/streaming-concurrency_test.ts
running 2 tests from ./packages/fresh-runtime/tests/streaming-concurrency_test.ts
two real Suspense streams complete in reverse order with isolated late head, assets, state and binding IDs ... ok (12ms)
request abort and locked reader cancellation both abandon suspended work ... ok (2ms)

ok | 2 passed | 0 failed (22ms)
```

## srvx-deno-abort_test.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/srvx-deno-abort_test.ts
```

```text
Check packages/fresh-runtime/tests/srvx-deno-abort_test.ts
running 1 test from ./packages/fresh-runtime/tests/srvx-deno-abort_test.ts
srvx/deno propagates disconnect through a locked Suspense stream without legacy warnings ... ok (235ms)

ok | 1 passed | 0 failed (244ms)
```

## hydration_browser.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/hydration_browser.ts
```

```text
Check packages/fresh-runtime/tests/hydration_browser.ts
running 4 tests from ./packages/fresh-runtime/tests/hydration_browser.ts
controlled island before boot at 390 and 1440 px, hydrate ...
------- output -------
{
  width: 390,
  adopt: false,
  after: [ true, true, "SO-10480", 3, 6 ],
  clicks: 1,
  clicked: [ true, false, "", 0, 0 ]
}
{
  width: 390,
  adopt: true,
  after: [ true, true, "SO-10480", 3, 6 ],
  clicks: 1,
  clicked: [ true, false, "SO-10480", 3, 6 ]
}
{
  width: 1440,
  adopt: false,
  after: [ true, true, "SO-10480", 3, 6 ],
  clicks: 1,
  clicked: [ true, false, "", 0, 0 ]
}
{
  width: 1440,
  adopt: true,
  after: [ true, true, "SO-10480", 3, 6 ],
  clicks: 1,
  clicked: [ true, false, "SO-10480", 3, 6 ]
}
----- output end -----
controlled island before boot at 390 and 1440 px, hydrate ... ok (1s)
controlled island before boot at 390 and 1440 px, render negative control ...
------- output -------
{
  width: 390,
  adopt: false,
  after: [ true, true, "", 0, 0 ],
  clicks: 1,
  clicked: [ true, false, "", 0, 0 ]
}
{
  width: 1440,
  adopt: false,
  after: [ true, true, "", 0, 0 ],
  clicks: 1,
  clicked: [ true, false, "", 0, 0 ]
}
----- output end -----
controlled island before boot at 390 and 1440 px, render negative control ... ok (1s)
a retained island receives partial props, keeps local state and unmounts exactly once ... ok (1s)
append and prepend bind only new controls and replacement releases detached subscriptions ... ok (1s)

ok | 4 passed | 0 failed (5s)
```

## nav-scroll_browser.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/nav-scroll_browser.ts
```

```text
Check packages/fresh-runtime/tests/nav-scroll_browser.ts
running 1 test from ./packages/fresh-runtime/tests/nav-scroll_browser.ts
region and f-no-scroll keep both axes, page resets, traversal restores the entry and its fetch URL ... ok (1s)

ok | 1 passed | 0 failed (1s)
```

## nav-region-concurrency_browser.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/nav-region-concurrency_browser.ts
```

```text
Check packages/fresh-runtime/tests/nav-region-concurrency_browser.ts
running 2 tests from ./packages/fresh-runtime/tests/nav-region-concurrency_browser.ts
a custom f-partial link leaves a deferred GET form and a sibling navigate request alive ... ok (1s)
controls in one parent can address separate children and late answers cannot overwrite a newer target ... ok (1s)

ok | 2 passed | 0 failed (2s)
```

## nav-post-fence_browser.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/nav-post-fence_browser.ts
```

```text
Check packages/fresh-runtime/tests/nav-post-fence_browser.ts
running 1 test from ./packages/fresh-runtime/tests/nav-post-fence_browser.ts
one command, preserved submission and entry keys, stale reply drained, explicit reopen and disposal ... ok (5s)

ok | 1 passed | 0 failed (5s)
```

## nav-prefetch_browser.ts

```sh
deno test --allow-all --frozen packages/fresh-runtime/tests/nav-prefetch_browser.ts
```

```text
Check packages/fresh-runtime/tests/nav-prefetch_browser.ts
running 1 test from ./packages/fresh-runtime/tests/nav-prefetch_browser.ts
direct-only intent is private, generation and URL bound, one-shot and drained to EOF ... ok (2s)

ok | 1 passed | 0 failed (2s)
```

## Packed consumer

The extra smoke probe used only the packed runtime and existing npm cache for the build.
The browser harness supplies a local HTTP listener for the emitted output. To repeat it,
start in `packages/fresh-runtime`. This reproduction uses a new temporary directory and
enables pipeline error propagation.

```sh
set -euo pipefail
t=$(mktemp -d)
s="$t/consumer"
src="$PWD"
mkdir -p "$s/routes/(_islands)"
deno pack --output "$t/fresh-s2.tgz" > "$t/packed" 2>&1
tar -xzf "$t/fresh-s2.tgz" -C "$s"
cd "$s"
deno eval --no-config --no-lock '
const pkg=JSON.parse(await Deno.readTextFile("package/package.json"));
const imports={};
for(const [name,version] of Object.entries({"@prefresh/vite":"4.0.2","magic-string":"1.5.0",nitro:"3.0.261103-rc",preact:"11.2.0","preact-render-to-string":"6.8.3",rolldown:"1.3.4",rou3:"1.0.0",vite:"8.4.1"})){
  if(!pkg.dependencies[name]) throw Error(name);
  imports[name]="npm:"+name+"@"+version;
}
for(const [key,entry] of Object.entries(pkg.exports))imports[pkg.name+key.slice(1)]="./package/"+entry.import.slice(2);
await Deno.writeTextFile("deno.json",JSON.stringify({imports}));
'
cat >vite.config.ts <<'EOF'
import { fresh } from '@netscript/fresh-runtime/vite';
export default {plugins:[fresh()]};
EOF
cat > 'routes/(_islands)/Field.tsx' <<'EOF'
import {useLayoutEffect,useRef,useState} from 'preact/hooks';
export default function Field({label}) {
  const [value,write]=useState('');
  const [count,increment]=useState(0);
  const ref=useRef();
  useLayoutEffect(()=>{write(ref.current.value); document.body.dataset.booted='1'},[]);
  return <section><label>{label}<input ref={ref} value={value} onInput={e=>write(e.currentTarget.value)}/></label>
  <button onClick={()=>increment(n=>n+1)}>Count</button><output>{count}</output></section>;
}
EOF
cat > routes/index.tsx <<'EOF'
import Field from './(_islands)/Field.tsx';
import {Partial} from '@netscript/fresh-runtime/runtime';
export default ({url}) => <main f-client-nav>
  <a href="/?step=2" f-partial="/?label=Updated">Update</a>
  <Partial name="editor"><Field key="field" label={url.searchParams.get('label')||'Original'}/></Partial>
</main>;
EOF
deno run -A --config deno.json --no-lock --cached-only npm:vite@8.4.1 build --configLoader native >"$t/packed-build" 2>&1
cmp "$src/THIRD_PARTY_NOTICES.md" .output/THIRD_PARTY_NOTICES.md
cmp "$src/THIRD_PARTY_NOTICES.md" .output/public/THIRD_PARTY_NOTICES.txt
deno eval --no-config --no-lock --cached-only --unstable-no-legacy-abort '
import {chromium} from "npm:playwright-core@1.63.0";
import assert from "node:assert/strict";
const {serveFixture}=await import(Deno.args[0]);
await using server=await serveFixture(Deno.cwd());
const browser=await chromium.launch();
try{
for(const width of [390,1440]){
 const page=await browser.newPage({viewport:{width,height:820}});
 page.setDefaultTimeout(5000);
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 const gate=Promise.withResolvers();
 await page.route("**/*.js",async route=>{await gate.promise;await route.continue()});
 await page.goto("http://127.0.0.1:"+server.addr.port+"/",{waitUntil:"commit"});
 const field=page.locator("input");
 await field.pressSequentially("SO-10480");
 await field.evaluate(el=>{window.initial=el;el.setSelectionRange(3,6)});
 gate.resolve();
 await page.waitForSelector("body[data-booted]");
 const read=()=>field.evaluate(el=>[el===window.initial,el===document.activeElement,el.value,el.selectionStart,el.selectionEnd]);
 const booted=await read();
 assert.deepEqual(booted,[true,true,"SO-10480",3,6]);
 await page.click("button");
 const clicked=await read();
 assert.deepEqual(clicked,[true,false,"SO-10480",3,6]);
 await page.click("a");
 await page.waitForFunction(()=>document.querySelector("label").textContent==="Updated");
 const updated=await read();
 assert.equal(updated[0],true);
 assert.equal(updated[2],"SO-10480");
 assert.equal(await page.textContent("output"),"1");
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({chromium:browser.version(),width,booted,clicked,updated,count:1,errors}));
 await page.close();
}
}finally{await browser.close()}
' "file://$src/scripts/browser-fixture.ts" | tee "$t/packed-browser"
test "$(wc -l < "$t/packed-browser")" -eq 2
sha256sum "$t/fresh-s2.tgz" .output/THIRD_PARTY_NOTICES.md .output/public/THIRD_PARTY_NOTICES.txt
```

The browser returned these records. The array fields are original node identity, focus,
value, selection start and selection end.

```jsonl
{"chromium":"153.0.8010.12","width":390,"booted":[true,true,"SO-10480",3,6],"clicked":[true,false,"SO-10480",3,6],"updated":[true,false,"SO-10480",3,6],"count":1,"errors":[]}
{"chromium":"153.0.8010.12","width":1440,"booted":[true,true,"SO-10480",3,6],"clicked":[true,false,"SO-10480",3,6],"updated":[true,false,"SO-10480",3,6],"count":1,"errors":[]}
```

The tarball SHA-256 was `3d218b2d7adf21a9b08faf5e8db2ca45750bedf9b086aea2c68180af8a6e0d46`.
Both emitted notice files were byte-identical to the runtime notice with SHA-256
`0b59d66944c24ba45bd5c41f70bc325e283d88aa7baf377607ac4d91083de10c`.
