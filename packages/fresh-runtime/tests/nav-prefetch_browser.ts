import { browserFixture } from '../scripts/browser-fixture.ts';

Deno.test('direct-only intent is private, generation and URL bound, one-shot and drained to EOF', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      let reads=0;
      export const handlers={GET:({req,url,isPartial})=>({
        data:isPartial? [++reads,req.method,req.headers.get('Fresh-Partial'),url.searchParams.get('part')].join(':'):'initial',
        headers:{'Cache-Control':'private, no-store'}
      })};
      export default ({data})=><main f-client-nav>
        <a id="a" f-intent="prefetch" href="/?show=a" f-partial="/?part=a">A</a>
        <a id="b" f-intent="prefetch" href="/?show=b" f-partial="/?part=b">B</a>
        <a id="external" f-intent="prefetch" href="https://external.invalid/">Other</a>
        <a id="foreign" f-intent="prefetch" href="/?show=c" f-partial="https://external.invalid/">Foreign</a>
        <a id="plain" href="/?part=page">Plain</a>
        <a id="off" f-client-nav={false} f-intent="prefetch" href="/?show=x">Off</a>
        <Partial name="content"><output>{data}</output></Partial>
      </main>`,
    },
    `
    await page.goto(url);
    await page.evaluate(()=>{
      window.log=[];
      window.calls=[];
      window.eof=0;
      for(const kind of ['started','claimed','drained'])document.addEventListener('intent.prefetch.'+kind,event=>{
        window.log.push([kind,event.detail]);
      });
      const real=window.fetch;
      window.fetch=async (address,options)=>{
        window.calls.push([address,options.method||'GET',options.cache,options.headers.get('Fresh-Partial')]);
        const response=await real(address,options);
        const body=response.body;
        const pipe=body.pipeTo.bind(body);
        body.pipeTo=async (...args)=>{await pipe(...args);window.eof++};
        return response;
      };
      const media=window.matchMedia.bind(window);
      window.matchMedia=query=>query==='(prefers-reduced-data: reduce)'?{matches:window.reduced}:media(query);
      Object.defineProperty(navigator,'connection',{configurable:true,get:()=>({saveData:window.saveData})});
    });
    const events=()=>page.evaluate(()=>window.log);
    const intent=(selector,type='pointerdown')=>page.dispatchEvent(selector,type);
    const click=selector=>page.locator(selector).evaluate(a=>a.click());
    const content=text=>page.waitForFunction(text=>document.querySelector('output').textContent===text,text);
    const drained=count=>page.waitForFunction(count=>window.log.filter(([kind])=>kind==='drained').length===count&&window.eof===count,count);
    for (const option of ['saveData','reduced']){
      await page.evaluate(key=>window[key]=true,option);
      await intent('#a');
      await page.evaluate(key=>window[key]=false,option);
    }
    for (const selector of ['#external','#foreign','#plain','#off'])await intent(selector);
    assert.deepEqual(await events(),[]);
    assert.deepEqual(await page.evaluate(()=>window.calls),[]);
    await intent('#a');
    await intent('#a','touchstart');
    await click('#a');
    await content('1:GET:true:a');
    const initial=await events();
    assert.deepEqual(initial.map(([name])=>name),['started','claimed']);
    assert.equal(initial[0][1].generation,initial[1][1].generation);
    assert.ok(initial[1][1].timeSavedMs>=0&&initial[1][1].timeSavedMs<=750);
    await click('#a');
    await content('2:GET:true:a');
    assert.equal((await events()).length,2);
    // Eviction and expiry both drain a live body to completion.
    await intent('#a');
    await intent('#b');
    await drained(1);
    await drained(2);
    await intent('#a');
    await click('#b');
    await drained(3);
    await content('6:GET:true:b');
    // A page generation change invalidates the pending request even if the URL is reused.
    await intent('#a');
    await click('#plain');
    await drained(4);
    await content('8:GET:true:page');
    await click('#a');
    await content('9:GET:true:a');
    const calls=await page.evaluate(()=>window.calls);
    assert.equal(calls.length,9);
    for(const [target,method,cache,partial] of calls){
      assert.equal(new URL(target).origin,url);
      assert.deepEqual([method,cache,partial],['GET','no-store','true']);
    }
    assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
    assert.equal((await events()).filter(([name])=>name==='claimed').length,1);
  `,
  );
});

Deno.test('prefetch skips fragment-only URLs and claims the same inherited partial as navigation', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ({url})=><main f-client-nav>
        <a id="hash" f-intent="prefetch" href="#part">hash</a>
        <section f-partial="/?actual"><a id="read" f-intent="prefetch" href="/?visible">go</a></section>
        <section f-partial="https://foreign.invalid/"><a id="foreign" f-intent="prefetch" href="/?wrong">other</a></section>
        <Partial name="box"><output>{url.search||'start'}</output></Partial>
      </main>`,
    },
    `
    await page.goto(url);
    const requests=[];
    page.on('request',r=>{if(r.headers()['fresh-partial'])requests.push(r.url())});
    await page.evaluate(()=>{
      window.intents=[];
      for(const action of ['started','claimed'])document.addEventListener('intent.prefetch.'+action,e=>window.intents.push(action+':'+e.detail.url));
    });
    for(const id of ['#hash','#foreign','#read'])await page.dispatchEvent(id,'pointerdown');
    await page.locator('#read').evaluate(link=>link.click());
    await page.waitForFunction(()=>document.querySelector('output').textContent==='?actual');
    assert.deepEqual(requests,[url+'/?actual']);
    assert.deepEqual(await page.evaluate(()=>window.intents),['started:'+url+'/?actual','claimed:'+url+'/?actual']);
    assert.equal(page.url(),url+'/?visible');
  `,
  );
});
