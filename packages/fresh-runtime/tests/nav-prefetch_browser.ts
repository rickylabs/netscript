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

const requestPage = `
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
    <a id="empty">No address</a>
    <a id="emptyRegion" f-partial="/?read">No address</a>
    <a id="external" href="https://external.invalid/">Other origin</a>
    <a id="foreign" f-partial="https://external.invalid/" href="/?x">Foreign partial</a>
    <form id="form" method="post" action="/?wait=0"><button>Save</button></form>
    <Partial name="content"><output>{data}</output></Partial>
  </main>`;

const requestHelpers = `
  await page.goto(url);
  const requests=[];
  page.on('request',request=>{if(request.headers()['fresh-partial'])requests.push(request.method()+request.url().slice(url.length))});
  await page.evaluate(()=>{
    window.log=[];
    window.asked={};
    window.reads=[0,0];
    window.unhandled=[];
    document.addEventListener('fresh:partial-load',event=>{
      window.reads[0]++;
      event.detail.finished.then(()=>window.reads[1]++);
    });
    window.addEventListener('unhandledrejection',event=>window.unhandled.push(String(event.reason)));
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
  // Every request reports its last byte, also when no click takes the answer.
  const finished=async count=>{
    await page.waitForFunction(count=>window.reads.every(reads=>reads===count),count);
    await page.evaluate(()=>window.reads.fill(0));
  };
`;

Deno.test('a page reads the answer of a click ahead of it, and one click takes it', async () => {
  await browserFixture(
    { 'routes/index.tsx': requestPage },
    `
    ${requestHelpers}
    assert.equal(await ask('#a'),'1:?a');
    // A second call asks for nothing, and it gets nothing.
    assert.equal(await ask('#a'),undefined);
    assert.equal(await ask('#a2'),undefined);
    assert.deepEqual(requests,['GET/?a']);
    await finished(1);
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

    // Back asks the server. The answer is for a click on the link.
    assert.equal(await ask('#region'),'6:?read');
    await page.goBack();
    await content('7:?read');
    assert.deepEqual(requests.splice(0),['GET/?read','GET/?read']);
    await click('#region');
    await content('6:?read');
    assert.deepEqual(requests,[]);
  `,
  );
});

Deno.test('an answer ends with its signal, with a write, and with a failure', async () => {
  await browserFixture(
    { 'routes/index.tsx': requestPage },
    `
    ${requestHelpers}
    // The page sees an error, and nothing waits for the click. It can ask again at once.
    assert.deepEqual(await page.evaluate(async()=>[
      (await window.ask('#fail')).status,
      (await window.ask('#fail')).status,
    ]),[503,200]);
    await click('#fail');
    await content('2:?fail');
    assert.deepEqual(requests.splice(0),['GET/?fail','GET/?fail']);
    await page.waitForFunction(()=>window.log.length===4);
    assert.deepEqual((await log()).sort(),['claimed/?fail','drained/?fail','started/?fail','started/?fail']);

    // Without any answer it is the same, also for the press of a direct intent.
    const lose=()=>page.route('**/?direct',route=>route.abort(),{times:1});
    const lost=()=>page.evaluate(()=>window.ask('#direct').then(()=>'answer',()=>'lost'));
    await lose();
    assert.equal(await page.evaluate(()=>window.ask('#direct').catch(()=>window.ask('#direct')).then(answer=>answer.status)),200);
    await finished(4);
    await giveUp('#direct');
    await lose();
    assert.equal(await lost(),'lost');
    await page.dispatchEvent('#direct','pointerdown');
    await click('#direct');
    await content('4:?direct');
    assert.equal(requests.splice(0).length,4);
    assert.deepEqual(await log(),['started','started','drained','started','started','claimed'].map(kind=>kind+'/?direct'));

    assert.equal(await ask('#a'),'5:?a');
    await giveUp('#a');
    await page.waitForFunction(()=>window.log.length===2);
    assert.deepEqual(await log(),['started/?a','drained/?a']);
    await click('#a');
    await content('6:?a');

    // A write changes what a page says, so an answer from before it is old.
    assert.equal(await ask('#region'),'7:?read');
    await click('#form button');
    await content('saved');
    await click('#region');
    await content('8:?read');

    // So is an answer that came while the write was running.
    await page.evaluate(()=>{document.querySelector('#form').action='/?wait=600'});
    await click('#form button');
    await page.waitForFunction(()=>document.querySelector('#form').dataset.freshState==='pending');
    assert.equal(await ask('#a'),'9:?a');
    await content('saved');
    await click('#a');
    await content('10:?a');

    // The server may have stored a write long before its reply is here.
    assert.equal(await ask('#region'),'11:?read');
    await click('#form button');
    await page.waitForFunction(()=>document.querySelector('#form').dataset.freshState==='pending');
    await click('#region');
    await content('12:?read');

    // A page may drop its copy. The failure of that copy is no error of the page.
    await lose();
    await page.evaluate(()=>void window.ask('#direct'));
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(()=>window.unhandled),[]);

    // A read is over with its last byte, and an answer without its end is none.
    await page.waitForFunction(()=>document.querySelector('#form').dataset.freshState!=='pending');
    await page.evaluate(()=>window.reads.fill(0));
    await log();
    for(const end of ['close','error']){
      await page.evaluate(()=>{
        const real=window.fetch;
        window.fetch=()=>{
          window.fetch=real;
          return Promise.resolve(new Response(new ReadableStream({start:body=>window.body=body})));
        };
        void window.ask('#a').then(answer=>answer.text()).catch(()=>{});
      });
      assert.equal(await ask('#a2'),undefined);
      assert.deepEqual(await page.evaluate(()=>window.reads),[1,0]);
      await page.evaluate(end=>window.body[end](),end);
      await finished(1);
      if(end==='close')await giveUp('#a');
    }
    await page.waitForFunction(()=>window.log.length===3);
    assert.deepEqual(await log(),['started/?a','drained/?a','started/?a']);

    // A click that waited for an error asks the server itself.
    await page.evaluate(()=>{
      const real=window.fetch;
      window.fetch=()=>{
        window.fetch=real;
        return new Promise(resolve=>window.reply=resolve);
      };
      void window.ask('#a');
    });
    await click('#a');
    await page.evaluate(()=>window.reply(new Response('',{status:503})));
    await content('13:?a');
    await page.evaluate(()=>window.reads.fill(0));
    await log();

    // Without a place for the copy, the page gets an error, and the request still ends.
    const error=page.waitForEvent('pageerror');
    await page.evaluate(()=>{
      const detail=Object.freeze({signal:new AbortController().signal});
      document.querySelector('#a').dispatchEvent(new CustomEvent('intent.prefetch.request',{bubbles:true,detail}));
    });
    await error;
    assert.match(errors.splice(0).join(),/not extensible/);
    await finished(1);

    // The document ends, and the answers with it.
    await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide')));
    await page.waitForFunction(()=>window.log.length===2);
    assert.deepEqual(await log(),['started/?a','drained/?a']);
    assert.equal(await ask('#region'),undefined);
  `,
  );
});

Deno.test('nothing is read ahead for a link that the browser opens itself', async () => {
  await browserFixture(
    { 'routes/index.tsx': requestPage },
    `
    ${requestHelpers}
    const all=[];
    page.on('request',request=>all.push(request.url()));
    for(const selector of ['#download','#window','#off','#same','#external','#foreign','#empty','#emptyRegion','#form','main'])
      assert.equal(await ask(selector),undefined,selector);
    await page.evaluate(()=>{
      const base=document.createElement('base');
      base.target='_blank';
      document.head.append(base);
    });
    assert.equal(await ask('#a'),undefined);
    await page.evaluate(()=>document.querySelector('#a').target='');
    assert.equal(await ask('#a'),undefined);
    await page.evaluate(()=>document.querySelector('base').remove());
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
