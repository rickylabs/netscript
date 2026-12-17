import { browserFixture } from '../scripts/browser-fixture.ts';

Deno.test('region and f-no-scroll keep both axes, page resets, traversal restores the entry and its fetch URL', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ({url})=><main f-client-nav style="height:3500px;width:3500px">
        <nav style="position:fixed;top:0;left:0">
          <a id="region" f-partial="/?content=region" href="/?show=region">Region</a>
          <a id="keep" f-no-scroll href="/?content=keep">No scroll</a>
          <a id="page" href="/?content=page">Page</a>
        </nav>
        <Partial name="page"><p>{url.searchParams.get('content')||'original'}</p></Partial>
      </main>`,
    },
    `
    await page.goto(url);
    const set=async(x,y)=>page.evaluate(([x,y])=>scrollTo(x,y),[x,y]);
    const check=async(text,position)=>{
      await page.waitForFunction(text=>document.querySelector('p').textContent===text,text);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.deepEqual(await page.evaluate(()=>[scrollX,scrollY]),position);
    };
    await set(271,819);
    await check('original',[271,819]);
    await page.click('#region');
    await check('region',[271,819]);
    assert.equal(new URL(page.url()).search,'?show=region');
    await set(395,951);
    await page.click('#keep');
    await check('keep',[395,951]);
    await set(714,1108);
    await page.click('#page');
    await check('page',[0,0]);
    await page.evaluate(()=>history.back());
    await check('keep',[714,1108]);
    await page.evaluate(()=>history.back());
    await check('region',[395,951]);
    assert.equal(new URL(page.url()).search,'?show=region');
    await page.evaluate(()=>history.back());
    await check('original',[271,819]);
  `,
  );
});
Deno.test('Back and Forward across a native pushState leave islands and managed regions in place', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      import Counter from './(_islands)/Counter.tsx';
      export default ({url})=><main>
        <Counter />
        <a id="next" f-client-nav href="/?content=next">Next</a>
        <Partial name="page"><p>{url.searchParams.get('content')||'original'}</p></Partial>
      </main>`,
      'routes/(_islands)/Counter.tsx': `
      import {useState} from 'preact/hooks';
      export default function Counter() {
        const [n, set] = useState(0);
        return <button onClick={() => set(n + 1)}>{n}</button>;
      }`,
    },
    `
    await page.goto(url);
    await page.click('button');
    await page.waitForFunction(()=>document.querySelector('button').textContent==='1');
    const fetches=[];
    page.on('request',r=>{
      if (r.isNavigationRequest() || r.headers()['fresh-partial']) fetches.push(r.url());
    });
    async function nativeEntry(label){
      const before=fetches.length;
      await page.evaluate(()=>history.pushState({tab:1},'', '?tab=1'));
      await page.evaluate(async()=>{await navigation.back().finished});
      await page.evaluate(async()=>{await navigation.forward().finished});
      assert.equal(await page.evaluate(()=>history.state.tab),1);
      assert.equal(await page.textContent('p'),label);
      assert.equal(await page.textContent('button'),'1');
      assert.deepEqual(fetches.slice(before),[]);
    }
    await nativeEntry('original');
    await page.click('#next');
    await page.waitForFunction(()=>document.querySelector('p').textContent==='next');
    assert.equal(fetches.length,1);
    await nativeEntry('next');
  `,
  );
});

const pages = {
  'routes/index.tsx': `
    import {Partial} from '@netscript/fresh-runtime/runtime';
    export default ({url})=>{
      const q=url.searchParams;
      if(q.has('region'))return <Partial name="logs"><i>loaded</i></Partial>;
      const page=q.get('page')||'home';
      return <main f-client-nav style="height:4000px;width:4000px">
        <nav style="position:fixed;top:0;left:0">
          <a id="logs" f-partial="/?region" href="/?tab=logs">Logs</a>
          <a id="next" href="/?page=two">Next</a>
          <a id="keep" f-no-scroll href="/?page=kept">Keep</a>
          <a id="error" href="/?page=recovered">Error</a>
        </nav>
        <Partial name="page"><output>{page}</output>
          {page!=='two'&&<Partial name="logs"><i>{q.has('tab')?'loaded':'empty'}</i></Partial>}
        </Partial>
      </main>
    }`,
};

Deno.test('traversing to a removed nested region restores the visible document', async () => {
  await browserFixture(
    pages,
    `
    await page.goto(url);
    await page.click('#logs');
    await page.waitForFunction(()=>document.querySelector('i').textContent==='loaded');
    await page.click('#next');
    await page.waitForFunction(()=>document.querySelector('output').textContent==='two');
    assert.equal(await page.locator('i').count(),0);
    await page.evaluate(()=>history.back());
    await page.waitForURL(url+'/?tab=logs');
    await page.waitForFunction(()=>document.querySelector('i')?.textContent==='loaded');
    assert.equal(await page.textContent('output'),'home');
    assert.equal(page.url(),url+'/?tab=logs');
  `,
  );
});

Deno.test('native pushState views support multi-step traversal and replaceState updates the fetch target', async () => {
  await browserFixture(
    pages,
    `
    await page.goto(url);
    const requests=[];
    page.on('request',r=>{if(r.isNavigationRequest()||r.headers()['fresh-partial'])requests.push(new URL(r.url()).search)});
    await page.click('#next');
    await page.waitForFunction(()=>document.querySelector('output').textContent==='two');
    await page.evaluate(()=>{history.pushState({tab:1},'', '?tab=1');history.go(-2)});
    await page.waitForURL(url+'/');
    await page.waitForFunction(()=>document.querySelector('output').textContent==='home');
    await page.evaluate(()=>history.go(2));
    await page.waitForURL(url+'/?tab=1');
    await page.waitForFunction(()=>document.querySelector('output').textContent==='two');
    assert.equal(await page.evaluate(()=>history.state.tab),1);
    await page.evaluate(async()=>{await navigation.back().finished});
    assert.deepEqual(requests,['?page=two','','?page=two']);
    await page.evaluate(()=>history.replaceState({view:'new'},'', '?page=replaced'));
    await page.click('#keep');
    await page.waitForFunction(()=>document.querySelector('output').textContent==='kept');
    await page.evaluate(()=>history.back());
    await page.waitForURL(url+'/?page=replaced');
    await page.waitForFunction(()=>document.querySelector('output').textContent==='replaced');
    assert.equal(requests.at(-1),'?page=replaced');
    assert.equal(await page.evaluate(()=>history.state.view),'new');
  `,
  );
});

Deno.test('slow region and no-scroll swaps leave user scrolling during the request untouched', async () => {
  await browserFixture(
    pages,
    `
    await page.goto(url);
    for(const [id,path,x,y] of [['logs','/?region',219,703],['keep','/?page=kept',1024,1988]]){
      const hold=Promise.withResolvers();
      await page.route(url+path,async route=>{await hold.promise;await route.continue()},{times:1});
      try{
        await Promise.all([page.waitForRequest(url+path),page.locator('#'+id).click({noWaitAfter:true})]);
        await page.evaluate(([x,y])=>scrollTo(x,y),[x,y]);
      }finally{hold.resolve()}
      await page.waitForFunction(id=>id==='logs'?document.querySelector('i').textContent==='loaded':document.querySelector('output').textContent==='kept',id);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.deepEqual(await page.evaluate(()=>[scrollX,scrollY]),[x,y]);
    }
  `,
  );
});

Deno.test('a failed managed page GET recovers at the visible URL without retaining stale DOM', async () => {
  await browserFixture(
    pages,
    `
    await page.goto(url);
    const calls=[];
    await page.route(url+'/?page=recovered',async route=>{
      const req=route.request();
      calls.push([req.method(),req.isNavigationRequest()]);
      if(!req.isNavigationRequest())return route.abort('failed');
      await route.continue();
    });
    await page.click('#error');
    await page.waitForFunction(()=>document.querySelector('output')?.textContent==='recovered');
    assert.deepEqual(calls,[['GET',false],['GET',true]]);
    assert.equal(page.url(),url+'/?page=recovered');
  `,
  );
});

Deno.test('fragment recovery requests a document on a missing page or a removed region', async () => {
  await browserFixture(
    {
      ...pages,
      'routes/plain.tsx': `export default ()=><main id="sec">plain</main>`,
    },
    `
    for(const region of [false,true]){
      await page.goto(url);
      const path=region?'/?tab=logs#top':'/plain#sec';
      const target=region?'#logs':'#next';
      const navigations=[];
      const observe=r=>{if(r.isNavigationRequest())navigations.push(r.method())};
      page.on('request',observe);
      await page.locator(target).evaluate((a,href)=>a.href=href,path);
      await page.click(target);
      if(region){
        await page.waitForFunction(()=>document.querySelector('i')?.textContent==='loaded');
        await page.click('#next');
        await page.waitForFunction(()=>document.querySelector('output')?.textContent==='two');
        await page.evaluate(()=>history.back());
      }
      await page.waitForURL(url+path);
      if(region)await page.waitForFunction(()=>document.querySelector('i')?.textContent==='loaded');
      else await page.waitForSelector('#sec');
      assert.equal(page.url(),url+path);
      assert.deepEqual(navigations,['GET']);
      page.off('request',observe);
    }
  `,
  );
});
