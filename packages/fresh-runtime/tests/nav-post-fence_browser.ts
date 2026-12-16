import { browserFixture } from '../scripts/browser-fixture.ts';

Deno.test('one command, preserved submission and entry keys, stale reply drained, explicit reopen and disposal', async () => {
  await browserFixture(
    {
      'Sheet.tsx': `
      import { Partial } from '@netscript/fresh-runtime/runtime';
      export function Sheet({state}){
        return <Partial name="sheet">{state==='closed'?<b>Closed</b>:
          <form id="edit" action="/command" f-partial="/command" method="POST" f-client-nav>
            <span id="state">{state}</span>
            <input name="__submission_id__" type="hidden" value="command-142"/>
            <input name="note" value="default"/>
            <button id="save">Save</button>
          </form>}
        </Partial>;
      }`,
      'routes/index.tsx': `
      import {Sheet} from '../Sheet.tsx';
      export default ({url})=><main f-client-nav>
        <form id="close" action="/" f-partial="/?state=closed"><button>Close</button></form>
        <form id="open" action="/" f-partial="/?state=open"><button>Open</button></form>
        <Sheet state={url.searchParams.get('state')||'open'}/>
      </main>`,
      'routes/command.tsx': `
      import {Sheet} from '../Sheet.tsx';
      const submissions=[];
      let effects=0;
      async function command({req}){
        const form=await req.formData();
        const note=form.get('note');
        submissions.push([req.method,form.get('__submission_id__'),req.headers.get('Idempotency-Key')]);
        if(note.startsWith('invalid'))return {data:note,status:Number(note.slice(-3))};
        effects++;
        return {data:'saved'};
      }
      export const handlers={GET:()=>Response.json({submissions,effects}),POST:command,PUT:command,PATCH:command,DELETE:command};
      export default ({data})=><Sheet state={data}/>;`,
    },
    `
    const hold=Promise.withResolvers(),committed=Promise.withResolvers();
    const disconnect=Promise.withResolvers();
    let requests=0;
    await page.addInitScript(()=>{
      window.reads=0;
      const native=window.fetch;
      window.fetch=async(...args)=>{
        const response=await native(...args);
        if(args[1]?.method==='POST'){
          const text=response.text.bind(response);
          response.text=async()=>{const html=await text();window.reads++;return html};
        }
        return response;
      };
    });
    await page.route('**/command',async route=>{
      if(route.request().method()==='GET')return route.continue();
      requests++;
      if(requests===1){
        const response=await route.fetch();
        committed.resolve();
        await hold.promise;
        return route.fulfill({response});
      }
      if(requests===6)return route.abort('failed');
      if(requests===7)return route.abort('aborted');
      if(requests===8){await disconnect.promise;return route.abort('aborted')}
      await route.continue();
    });
    await page.goto(url);
    const key=()=>page.evaluate(()=>navigation.currentEntry.key);
    const before=await key();
    const stats=()=>page.evaluate(async()=>await(await fetch('/command')).json());
    const expected=['POST','command-142','command-142'];
    try{
      await page.fill('input[name=note]','once');
      await page.evaluate(()=>{const form=document.querySelector('#edit');form.requestSubmit();form.requestSubmit()});
      const deadline=AbortSignal.timeout(4000);
      await Promise.race([committed.promise,new Promise((_,reject)=>deadline.addEventListener('abort',()=>reject(deadline.reason),{once:true}))]);
      assert.deepEqual(await stats(),{submissions:[expected],effects:1});
      assert.equal(await key(),before);
      await page.click('#close button');
      await page.waitForSelector('b');
      assert.equal(await key(),before);
    }finally{hold.resolve()}
    await page.waitForFunction(()=>window.reads===1);
    assert.equal(requests,1);
    assert.equal(await page.textContent('b'),'Closed');
    assert.equal(await page.locator('#edit').count(),0);
    assert.equal(page.url(),url+'/');
    assert.equal(await key(),before);
    assert.deepEqual(await stats(),{submissions:[expected],effects:1});
    await page.click('#open button');
    await page.waitForSelector('#edit');
    for(const [method,status] of [['POST',422],['PUT',500],['PATCH',422],['DELETE',500]]){
      const note='invalid'+status;
      await page.fill('input[name=note]',note);
      await page.evaluate(method=>document.querySelector('#edit').setAttribute('method',method),method);
      await page.click('#save');
      await page.waitForFunction(note=>document.querySelector('#state')?.textContent===note,note);
      assert.equal(await page.inputValue('input[name=note]'),note);
      assert.deepEqual((await stats()).submissions.at(-1),[method,...expected.slice(1)]);
      assert.equal(await key(),before);
    }
    for(const count of [6,7]){
      await page.click('#save');
      await page.waitForSelector('#edit[data-fresh-state=uncertain]');
      assert.equal(requests,count);
    }
    assert.equal((await stats()).effects,1);
    assert.equal(await key(),before);
    // Dispose during a real command fetch. No retry or synthetic submit on abort.
    try {
      await Promise.all([page.waitForRequest('**/command'),page.click('#save')]);
      await page.waitForSelector('#edit[data-fresh-state=pending]');
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false})));
      await page.waitForSelector('#edit[data-fresh-state=uncertain]');
    }finally{disconnect.resolve()}
    // A non-persisted pagehide tears down the same listeners registered by boot.
    assert.equal(await page.evaluate(()=>{
      window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false}));
      const event=new SubmitEvent('submit',{cancelable:true,bubbles:true});
      document.querySelector('#edit').dispatchEvent(event);
      return event.defaultPrevented;
    }),false);
    assert.equal(requests,8);
  `,
  );
});

Deno.test('relative action validation keeps edited values and reordered groups without replacing private fields', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export const handlers={GET:()=>({data:null}),POST:()=>({status:422,data:'invalid'})};
      export default ({data})=><main f-client-nav><Partial name="sheet">
        <form action="/" method="post">
          <input name="token" type="hidden" value={data?'new':'old'}/>
          <input name="password" type="password"/>
          <input name="note" value="initial"/>
          {['radio','checkbox'].map(type=>(data?['b','a']:['a','b']).map(value=>
            <input name={type} type={type} value={value}/>))}
          <select name="multi" multiple>{['x','y','z'].map(v=><option value={v}>{v}</option>)}</select>
          <button>{data||'save'}</button>
        </form>
      </Partial></main>`,
    },
    `
    await page.goto(url);
    await page.fill('[name=note]','before');
    await page.fill('[name=password]','private');
    await page.check('[type=radio][value=b]');
    await page.check('[type=checkbox][value=a]');
    await page.selectOption('select',['x','z']);
    const gate=Promise.withResolvers();
    await page.route(url+'/',async route=>{await gate.promise;await route.continue()});
    try{
      await Promise.all([page.waitForRequest(r=>r.method()==='POST'),page.click('button')]);
      await page.fill('[name=note]','during');
    }finally{gate.resolve()}
    await page.waitForFunction(()=>document.querySelector('button').textContent==='invalid');
    assert.deepEqual(await page.evaluate(()=>[...new FormData(document.querySelector('form'))]),
      [['token','new'],['password',''],['note','during'],['radio','b'],['checkbox','a'],['multi','x'],['multi','z']]);
  `,
  );
});

Deno.test('GET overrides preserve duplicate entries and ordinary action and target field names', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ({url})=><main f-client-nav>
        <form action="/" f-partial={'/?preserved=1&tag=stale'}>
          <input name="action" value="search"/><input name="target" value="orders"/>
          <input name="tag" value="a"/><input name="tag" value="b"/>
          <select name="choice" multiple><option selected value="1">first</option><option selected value="2">second</option></select>
          <button name="submitter" value="yes">Go</button>
        </form>
        <Partial name="list"><output>{url.search||'empty'}</output></Partial>
      </main>`,
    },
    `
    await page.goto(url);
    const requests=[];
    page.on('request',r=>{if(r.headers()['fresh-partial'])requests.push(r.url())});
    const submit=()=>page.evaluate(()=>{
      const form=document.querySelector('form');
      const event=new SubmitEvent('submit',{submitter:form.querySelector('button'),bubbles:true,cancelable:true});
      form.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(await submit(),true);
    await page.waitForFunction(()=>document.querySelector('output').textContent!=='empty');
    const expected='?preserved=1&action=search&target=orders&tag=a&tag=b&choice=1&choice=2&submitter=yes';
    assert.equal(await page.textContent('output'),expected);
    assert.deepEqual(requests,[url+'/'+expected]);
    await page.evaluate(()=>document.querySelector('form').setAttribute('target','_blank'));
    assert.equal(await submit(),false);
    assert.equal(page.url(),url+'/');
  `,
  );
});

Deno.test('only overlapping reads fence a command and a connected form always reaches a terminal state', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export const handlers={GET:({url})=>({data:url.searchParams.get('read')}),POST:()=>({data:'result'})};
      export default ({data,url})=>data?<Partial name={data}><span data-read={url.search?'yes':undefined} id={data}>{data}</span></Partial>:<main f-client-nav>
        <form id="write" action="/" method="post"><button>Write</button></form>
        {['result','sibling'].map(name=><form id={name+'-read'} f-partial={'/?read='+name}><button>{name}</button></form>)}
        <Partial name="result"><b>initial</b></Partial><Partial name="sibling"/>
      </main>`,
    },
    `
    await page.goto(url);
    const key=await page.evaluate(()=>navigation.currentEntry.key);
    await page.evaluate(()=>{
      window.states=[];
      document.addEventListener('fresh:submission',e=>window.states.push(e.detail.state));
    });
    let calls=0;
    for(const target of ['sibling','result']){
      const hold=Promise.withResolvers();
      await page.route(url+'/',async route=>{
        calls++;
        const response=await route.fetch();
        await hold.promise;
        return route.fulfill({response});
      },{times:1});
      try{
        await Promise.all([page.waitForRequest(r=>r.method()==='POST'),page.click('#write button')]);
        await page.click('#'+target+'-read button');
        await page.waitForSelector('#'+target+'[data-read=yes]');
      }finally{hold.resolve()}
      await page.waitForFunction(count=>window.states.length===2*count,calls);
      assert.equal(await page.getAttribute('#write','data-fresh-state'),target==='result'?'superseded':'complete');
      assert.equal(await page.getAttribute('#result','data-read'),target==='result'?'yes':null);
    }
    assert.deepEqual(await page.evaluate(()=>window.states),['pending','complete','pending','superseded']);
    assert.equal(await page.evaluate(()=>navigation.currentEntry.key),key);
    assert.equal(calls,2);
  `,
  );
});

Deno.test('raw redirects never replay a command and only a trusted partial redirect can start a GET', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export const handlers={GET:()=>({data:null}),POST:({url})=>{
        const value=url.searchParams.get('code');
        if(value==='partial')return new Response(null,{status:204,headers:{'Fresh-Redirect':'/done'}});
        if(value==='foreign')return new Response(null,{status:204,headers:{'Fresh-Redirect':'https://foreign.invalid/done'}});
        if(value==='credentials')return new Response(null,{status:204,headers:{'Fresh-Redirect':'http://user@'+url.host+'/done'}});
        return new Response(null,{status:Number(value),headers:{Location:'/done'}});
      }};
      export default ()=><main f-client-nav><form method="post" action="/">
        <input type="hidden" name="__submission_id__" value="unique"/><button>Go</button>
      </form><Partial name="page">here</Partial></main>`,
      'routes/done.tsx': `export default ()=><h1>done</h1>`,
    },
    `
    await page.goto(url);
    const calls=[];
    page.on('request',r=>{if(r.method()!=='GET'||r.url().endsWith('/done'))calls.push([r.method(),r.url(),r.headers()['idempotency-key']??null])});
    const blocked=['307','308','foreign','credentials'];
    for(const code of blocked){
      await page.evaluate(code=>{const form=document.querySelector('form');form.removeAttribute('data-fresh-state');form.action='/?code='+code;form.requestSubmit()},code);
      await page.waitForSelector('form[data-fresh-state=uncertain]');
      assert.equal(page.url(),url+'/');
    }
    assert.deepEqual(calls,blocked.map(code=>['POST',url+'/?code='+code,'unique']));
    await page.evaluate(()=>document.querySelector('form').action='/?code=partial');
    await page.click('button');
    await page.waitForURL(url+'/done');
    assert.equal(await page.textContent('h1'),'done');
    assert.deepEqual(calls.slice(blocked.length),[['POST',url+'/?code=partial','unique'],['GET',url+'/done',null]]);
  `,
  );
});

Deno.test('managed POST gets a receipt through the real server redirect without replaying the submission', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export default ()=><main f-client-nav>
        <form method="post" action="/checkout">
          <input type="hidden" name="__submission_id__" value="once"/>
          <button>Submit</button>
        </form><Partial name="page">Checkout</Partial></main>`,
      'routes/checkout.ts': `
      export const handlers={POST:ctx=>{
        const status=Number(ctx.url.searchParams.get('code'));
        const response=ctx.redirect('receipt?code='+status,status);
        response.headers.append('Set-Cookie','order='+status+'; HttpOnly; Path=/');
        return response;
      }};`,
      'routes/receipt.tsx': `
      export const handlers={GET:ctx=>({data:ctx.req.headers.get('Cookie')})};
      export default ({data})=><h1>{data}</h1>`,
    },
    `
    for (const code of [302,303]) {
      await page.goto(url);
      const requests=[];
      const observe=r=>{
        if (r.url().includes('?code=')) requests.push([r.method(),r.url(),r.headers()['idempotency-key']??null]);
      };
      page.on('request',observe);
      await page.evaluate(code=>document.querySelector('form').action='/checkout?code='+code,code);
      const ack=page.waitForResponse(r=>r.request().method()==='POST');
      await page.click('button');
      assert.equal((await ack).status(),204);
      await page.waitForURL(url+'/receipt?code='+code);
      assert.equal(await page.textContent('h1'),'order='+code);
      page.off('request',observe);
      assert.deepEqual(requests,[['POST',url+'/checkout?code='+code,'once'],['GET',url+'/receipt?code='+code,null]]);
    }
  `,
  );
});

Deno.test('a same-page fragment redirect gets fresh content once without forwarding the POST key', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      let count=0;
      export const handlers={
        GET:()=>({data:count}),
        POST:ctx=>{count++;return ctx.redirect('/#comment-'+count,303)}
      };
      export default ({data})=><main f-client-nav>
        <form method="post" action="/">
          <input type="hidden" name="__submission_id__" value="comment"/>
          <button>Send</button>
        </form>
        <article id={'comment-'+data}>{data}</article>
      </main>`,
    },
    `
    await page.goto(url);
    const calls=[];
    page.on('request',r=>{
      if(r.method()==='POST'||r.isNavigationRequest())calls.push([r.method(),r.headers()['idempotency-key']??null]);
    });
    await page.click('button');
    await page.waitForURL(url+'/#comment-1');
    await page.waitForSelector('#comment-1');
    assert.equal(await page.textContent('article'),'1');
    assert.deepEqual(calls,[['POST','comment'],['GET',null]]);
  `,
  );
});

Deno.test('terminal submission events still reach the document after replacing the form', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      export const handlers={GET:()=>({data:false}),POST:()=>({data:true})};
      export default ({data})=><main f-client-nav><Partial name="form">
        {data?<output>done</output>:<form method="post"><button>Send</button></form>}
      </Partial></main>`,
    },
    `
    await page.goto(url);
    await page.evaluate(()=>{
      window.states=[];
      document.addEventListener('fresh:submission',e=>window.states.push(e.detail.state));
    });
    await page.click('button');
    await page.waitForSelector('output');
    assert.deepEqual(await page.evaluate(()=>window.states),['pending','complete']);
  `,
  );
});
