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
