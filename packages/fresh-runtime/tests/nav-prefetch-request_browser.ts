import { browserFixture } from '../scripts/browser-fixture.ts';

const page = `
  import {Partial} from '@netscript/fresh-runtime/runtime';
  let reads=0;
  const wait=url=>new Promise(done=>setTimeout(done,Number(url.searchParams.get('wait'))));
  export const handlers={
    async GET({url,isPartial}){
      await wait(url);
      const status=isPartial&&++reads===1&&url.searchParams.has('fail')?503:200;
      return {data:isPartial?[reads,url.search].join(':'):'initial',status};
    },
    async POST({url}){
      await wait(url);
      return {data:'saved'};
    },
  };
  export default ({data})=><main f-client-nav>
    <a id="a" href="/?a">A</a>
    <a id="a2" href="/?a#second">A, second section</a>
    <a id="slow" href="/?slow&wait=300">Slow</a>
    <a id="fail" href="/?fail">Fail</a>
    <a id="region" href="/?shown" f-partial="/?read">Region</a>
    <a id="direct" f-intent="prefetch" href="/?direct">Direct</a>
    <a id="download" download href="/?x">Download</a>
    <a id="window" target="_blank" href="/?x">Window</a>
    <a id="off" f-client-nav={false} href="/?x">Off</a>
    <a id="same" href="#second">Same page</a>
    <a id="external" href="https://external.invalid/">Other origin</a>
    <a id="foreign" f-partial="https://external.invalid/" href="/?x">Foreign partial</a>
    <form id="form" method="post" action="/?wait=0"><button>Save</button></form>
    <Partial name="content"><output>{data}</output></Partial>
  </main>`;

const helpers = `
  await page.goto(url);
  const requests=[];
  page.on('request',request=>{if(request.headers()['fresh-partial'])requests.push(request.method()+request.url().slice(url.length))});
  await page.evaluate(()=>{
    window.log=[];
    window.asked={};
    for(const kind of ['started','claimed','drained'])document.addEventListener('intent.prefetch.'+kind,event=>{
      window.log.push(kind+event.detail.url.slice(location.origin.length));
    });
    // A page gets a copy of the answer, or nothing when the browser opens the link itself.
    window.ask=selector=>{
      const giveUp=new AbortController();
      const detail={signal:giveUp.signal};
      document.querySelector(selector).dispatchEvent(new CustomEvent('intent.prefetch.request',{bubbles:true,detail}));
      window.asked[selector]=giveUp;
      return detail.response;
    };
  });
  const ask=selector=>page.evaluate(async selector=>{
    const response=await window.ask(selector);
    return response&&/<output>([^<]*)/.exec(await response.text())[1].replace('&amp;','&');
  },selector);
  const giveUp=selector=>page.evaluate(selector=>window.asked[selector].abort(),selector);
  const click=selector=>page.locator(selector).evaluate(a=>a.click());
  const content=text=>page.waitForFunction(text=>document.querySelector('output').textContent===text,text);
  const log=()=>page.evaluate(()=>window.log.splice(0));
`;

Deno.test('a page reads the answer of a click ahead of it, and one click takes it', async () => {
  await browserFixture(
    { 'routes/index.tsx': page },
    `
    ${helpers}
    assert.equal(await ask('#a'),'1:?a');
    // A second call asks for nothing, and it gets nothing.
    assert.equal(await ask('#a'),undefined);
    assert.equal(await ask('#a2'),undefined);
    assert.deepEqual(requests,['GET/?a']);
    // The hash is not part of the request.
    await click('#a2');
    await content('1:?a');
    assert.equal(page.url(),url+'/?a#second');
    assert.deepEqual(await log(),['started/?a','claimed/?a']);
    // The next click asks the server again.
    await click('#a');
    await content('2:?a');
    assert.deepEqual(requests.splice(0),['GET/?a','GET/?a']);

    // A click that comes before the answer waits for it.
    const waiting=ask('#slow');
    await page.waitForFunction(()=>window.log.length>0);
    assert.equal(await ask('#slow'),undefined);
    await click('#slow');
    await content('3:?slow&wait=300');
    assert.equal(await waiting,'3:?slow&wait=300');
    assert.deepEqual(requests.splice(0),['GET/?slow&wait=300']);

    // The page gives its answers up when the address changes. The click has its own by then.
    await page.evaluate(()=>navigation.addEventListener('currententrychange',()=>window.asked['#region'].abort(),{once:true}));
    assert.equal(await ask('#region'),'4:?read');
    await click('#region');
    await content('4:?read');
    assert.equal(page.url(),url+'/?shown');
    assert.deepEqual(requests.splice(0),['GET/?read']);

    // A press on a link with a direct intent uses the answer that is there.
    assert.equal(await ask('#direct'),'5:?direct');
    await page.dispatchEvent('#direct','pointerdown');
    await click('#direct');
    await content('5:?direct');
    assert.deepEqual(requests.splice(0),['GET/?direct']);
  `,
  );
});

Deno.test('an answer ends with its signal, with a write, and with a failure', async () => {
  await browserFixture(
    { 'routes/index.tsx': page },
    `
    ${helpers}
    // The first answer is an error. The page sees it, and the click asks again.
    assert.equal(await page.evaluate(async()=>(await window.ask('#fail')).status),503);
    await click('#fail');
    await content('2:?fail');
    assert.deepEqual(requests.splice(0),['GET/?fail','GET/?fail']);
    await log();

    assert.equal(await ask('#a'),'3:?a');
    await giveUp('#a');
    await page.waitForFunction(()=>window.log.length===2);
    assert.deepEqual(await log(),['started/?a','drained/?a']);
    await click('#a');
    await content('4:?a');

    // A write changes what a page says, so an answer from before it is old.
    assert.equal(await ask('#region'),'5:?read');
    await click('#form button');
    await content('saved');
    await click('#region');
    await content('6:?read');

    // So is an answer that came while the write was running.
    await page.evaluate(()=>{document.querySelector('#form').action='/?wait=600'});
    await click('#form button');
    await page.waitForFunction(()=>document.querySelector('#form').dataset.freshState==='pending');
    assert.equal(await ask('#a'),'7:?a');
    await content('saved');
    await click('#a');
    await content('8:?a');

    // The server may have stored a write long before its reply is here.
    assert.equal(await ask('#region'),'9:?read');
    await click('#form button');
    await page.waitForFunction(()=>document.querySelector('#form').dataset.freshState==='pending');
    await click('#region');
    await content('10:?read');
  `,
  );
});

Deno.test('nothing is read ahead for a link that the browser opens itself', async () => {
  await browserFixture(
    { 'routes/index.tsx': page },
    `
    ${helpers}
    const all=[];
    page.on('request',request=>all.push(request.url()));
    for(const selector of ['#download','#window','#off','#same','#external','#foreign','#form','main'])
      assert.equal(await ask(selector),undefined,selector);
    // The page has to say how long an answer is good for.
    assert.equal(await page.evaluate(()=>{
      const over=new AbortController();
      over.abort();
      return [{signal:over.signal},{signal:{}},{},null].some(detail=>{
        document.querySelector('#a').dispatchEvent(new CustomEvent('intent.prefetch.request',{bubbles:true,detail}));
        return Boolean(detail?.response);
      });
    }),false);
    await page.evaluate(()=>{
      const media=window.matchMedia.bind(window);
      window.matchMedia=query=>query==='(prefers-reduced-data: reduce)'?{matches:window.reduced}:media(query);
      Object.defineProperty(navigator,'connection',{configurable:true,get:()=>({saveData:window.saveData})});
    });
    for(const option of ['saveData','reduced']){
      await page.evaluate(key=>window[key]=true,option);
      assert.equal(await ask('#a'),undefined,option);
      await page.evaluate(key=>window[key]=false,option);
    }
    assert.deepEqual(all,[]);
    assert.deepEqual(await log(),[]);
    assert.equal(await ask('#a'),'1:?a');
  `,
  );
});

Deno.test('the cache of the browser gives a click the page that a script asked for', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      let reads=0;
      export const handlers={GET:({url,isPartial})=>({
        data:url.search?[++reads,isPartial?'partial':'page'].join(':'):'initial',
        headers:{'Cache-Control':'max-age=60'},
      })};
      export default ({data})=><main><a href="">Open</a><Partial name="content"><output>{data}</output></Partial></main>`,
    },
    `
    const read=(path,headers={})=>page.evaluate(async([path,headers])=>{
      const text=await(await fetch(path,{headers})).text();
      return [text.startsWith('<!DOCTYPE html>'),/<output>([^<]*)/.exec(text)[1]];
    },[path,headers]);
    const open=async path=>{
      await page.locator('a').evaluate((link,path)=>{link.href=path},path);
      await page.locator('a').click();
      await page.waitForURL(url+path);
      return page.locator('output').textContent();
    };
    const partial={'Fresh-Partial':'true'};
    await page.goto(url);
    // The page first, then its partial: the click opens the page from the cache.
    assert.deepEqual(await read('/?one'),[true,'1:page']);
    assert.equal(await open('/?one'),'1:page');
    assert.deepEqual(await read('/?one',partial),[false,'2:partial']);
    assert.deepEqual(await read('/?one',partial),[false,'2:partial']);
    // The partial first: it never opens as a page.
    await page.goto(url);
    assert.deepEqual(await read('/?two',partial),[false,'3:partial']);
    assert.equal(await open('/?two'),'4:page');
    assert.deepEqual(await read('/?two'),[true,'4:page']);
  `,
  );
});
