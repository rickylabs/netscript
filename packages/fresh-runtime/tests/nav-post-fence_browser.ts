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
