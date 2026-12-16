import { browserFixture } from '../scripts/browser-fixture.ts';

Deno.test('a custom f-partial link leaves a deferred GET form and a sibling navigate request alive', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default () => <main f-client-nav>
        <Partial name="body"><form id="defer" action="/" f-partial="/items/7/body" method="GET" hidden /></Partial>
        <Partial name="aside"><a id="aside" href="/?aside" f-partial="/items/7/aside">Load aside</a></Partial>
        <Partial name="logs"><a id="logs" href="/?logs" f-partial="/items/7/tabs/logs">Logs</a></Partial>
      </main>`,
      'routes/items/7/[...path].tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ({params})=>{
        const name=params.path.split('/').at(-1);
        return <Partial name={name}><strong id={name+'-done'}>{name}</strong></Partial>;
      }`,
    },
    `
    const hold=Promise.withResolvers();
    const failed=[], paths=[];
    page.on('requestfailed',r=>failed.push(r.url()));
    await page.route('**/items/7/**',async route=>{
      const req=route.request();
      assert.equal(req.headers()['fresh-partial'],'true');
      const path=new URL(req.url()).pathname;
      paths.push(path);
      if(!path.endsWith('/logs'))await hold.promise;
      await route.continue();
    });
    await page.goto(url);
    await page.evaluate(()=>{window.aborts=0;navigation.addEventListener('navigate',e=>{
      e.signal.addEventListener('abort',()=>window.aborts++);
    })});
    try{
      await Promise.all([page.waitForRequest('**/items/7/body'),page.evaluate(()=>document.querySelector('#defer').requestSubmit())]);
      await Promise.all([page.waitForRequest('**/items/7/aside'),page.locator('#aside').click({noWaitAfter:true})]);
      await page.click('#logs');
      await page.waitForSelector('#logs-done');
      assert.equal(await page.locator('#aside-done,#body-done').count(),0);
      assert.equal(await page.evaluate(()=>window.aborts),1);
    }finally{hold.resolve()}
    await page.waitForSelector('#body-done');
    await page.waitForSelector('#aside-done');
    assert.equal(await page.locator('strong').count(),3);
    assert.deepEqual(paths,['/items/7/body','/items/7/aside','/items/7/tabs/logs']);
    assert.deepEqual(failed,[]);
    assert.equal(new URL(page.url()).search,'?logs');
  `,
  );
});

Deno.test('controls in one parent can address separate children and late answers cannot overwrite a newer target', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ({url})=>{
        const target=url.searchParams.get('target');
        if(target)return <Partial name={target}><output id={target}>{url.searchParams.get('value')}</output></Partial>;
        return <main f-client-nav><Partial name="shell">
          <a id="first" f-partial="/?target=x&value=first" href="/?one">First</a>
          <a id="second" f-partial="/?target=y&value=second" href="/?two">Second</a>
          <a id="late" f-partial="/?target=x&value=late" href="/?three">Late</a>
          <a id="new" f-partial="/?target=x&value=new" href="/?four">New</a>
          <Partial name="x"/><Partial name="y"/>
        </Partial></main>
      }`,
    },
    `
    await page.goto(url);
    const wait=async(name)=>page.waitForFunction(name=>document.querySelector('#'+name)?.textContent,name);
    for(const [slow,fast] of [['first','second'],['late','new']]){
      const gate=Promise.withResolvers();
      const pattern='**/*value='+slow;
      await page.route(pattern,async route=>{await gate.promise;await route.continue()});
      const finished=page.waitForResponse(pattern).then(res=>res.finished()).catch(error=>error.message);
      try{
        await Promise.all([page.waitForRequest(pattern),page.locator('#'+slow).click({noWaitAfter:true})]);
        await page.click('#'+fast);
        await wait(fast==='second'?'y':'x');
      }finally{gate.resolve()}
      assert.equal(await finished,null);
      if(slow==='first')await wait('x');
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.textContent('#x'),slow==='first'?'first':'new');
      assert.equal(await page.textContent('#y'),'second');
    }
  `,
  );
});

Deno.test('a slow outer replace cannot delete a newer live child and a missing target cannot run bindings', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ()=><main f-client-nav>
        {['outer','inner','missing'].map(id=><a id={id} f-partial={'/'+id} href={'/?'+id}>{id}</a>)}
        <Partial name="shell"><Partial name="child"><p>initial</p></Partial></Partial>
      </main>`,
    },
    `
    const hold=Promise.withResolvers();
    await page.route('**/{outer,inner,missing}',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/outer')await hold.promise;
      const [name,label]=path==='/outer'?['shell','obsolete']:path==='/inner'?['child','current']:['unknown','absent'];
      const extra=path==='/missing'?'<script type="module" data-fresh-partial>const data=(window.executed=true,{});</script>':'';
      await route.fulfill({contentType:'text/html',body:'<!--fresh-head--><!--/fresh-head--><!--fresh-partial:replace:'+name+'--><p>'+label+'</p><!--/fresh-partial-->'+extra});
    });
    await page.goto(url);
    const drained=page.waitForResponse('**/outer').then(res=>res.finished());
    try{
      await Promise.all([page.waitForRequest('**/outer'),page.locator('#outer').click({noWaitAfter:true})]);
      await page.click('#inner');
      await page.waitForFunction(()=>document.querySelector('p')?.textContent==='current');
    }finally{hold.resolve()}
    await drained;
    await page.click('#missing');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate(()=>[document.querySelector('p').textContent,!!window.executed]),['current',false]);
  `,
  );
});

Deno.test('a head and mixed row and ordinary regions preserve table context', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial, Head} from '@netscript/fresh-runtime/runtime';
      export default ({url})=><main f-client-nav>
        <a id="next" href="/?next" f-partial="/?next">next</a>
        <Head><title>{url.search?'orders':'list'}</title></Head>
        <Partial name="status"><output>{url.search?'ready':'idle'}</output></Partial>
        <table><tbody><Partial name="rows" mode="append"><tr><td>{url.search?'two':'one'}</td></tr></Partial></tbody></table>
      </main>`,
    },
    `
    await page.goto(url);
    await page.click('#next');
    await page.waitForFunction(()=>document.title==='orders');
    assert.equal(await page.textContent('output'),'ready');
    assert.deepEqual(await page.locator('tbody > tr > td').allTextContents(),['one','two']);
  `,
  );
});

Deno.test('malformed, rejected and insecure-context binding handoffs release form ownership', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ()=><main f-client-nav>
        <form action="/write" method="post"><button>Submit</button></form>
        <Partial name="result"><p>initial</p></Partial>
      </main>`,
    },
    `
    let i=0;
    await page.route('**/write',async route=>{
      const code=['const data=(()=>{throw Error("bad data")})();','const data=;','const data={events:[],signals:[],islands:[]};'][i++];
      await route.fulfill({contentType:'text/html',body:'<!--fresh-head--><!--/fresh-head--><!--fresh-partial:replace:result--><p>saved</p><script>window.unmarked=true</script><!--/fresh-partial--><script type="module" data-fresh-partial>'+code+'</script>'});
    });
    await page.goto(url);
    await page.evaluate(()=>{
      window.states=[];
      document.addEventListener('fresh:submission',e=>window.states.push(e.detail.state));
    });
    for(let attempt=0;attempt<3;attempt++){
      if(attempt===2)await page.evaluate(()=>Object.defineProperty(crypto,'randomUUID',{value:undefined}));
      await page.click('button');
      await page.waitForFunction(n=>window.states.length===2*n,attempt+1);
      assert.equal(await page.textContent('p'),attempt===2?'saved':'initial');
    }
    assert.deepEqual(await page.evaluate(()=>[window.states,!!window.unmarked,document.head.querySelectorAll('script[type=module]:not([src])').length]),
      [['pending','uncertain','pending','uncertain','pending','complete'],false,0]);
    assert.equal(i,3);
    // A genuine inline parse error bypasses both the wrapper and the script
    // element's onerror in Chromium. Verify the diagnostic and bounded cleanup.
    const broken=await browser.newPage();
    try{
      await broken.clock.install();
      await broken.route('**/write',route=>route.fulfill({contentType:'text/html',body:
        '<!--fresh-head--><!--/fresh-head--><!--fresh-partial:replace:result--><p>bad</p><!--/fresh-partial--><script type="module" data-fresh-partial>const data={name:};</script>'}));
      await broken.goto(url);
      const [diagnostic]=await Promise.all([broken.waitForEvent('pageerror',{timeout:5000}),broken.click('button')]);
      assert.equal(diagnostic.name,'SyntaxError');
      await broken.clock.fastForward(15100);
      assert.equal(await broken.getAttribute('form','data-fresh-state'),'uncertain');
      assert.equal(await broken.textContent('p'),'initial');
      assert.equal(await broken.locator('head script[type=module]:not([src])').count(),0);
    }finally{await broken.close()}
  `,
  );
});
