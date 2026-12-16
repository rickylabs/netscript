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
