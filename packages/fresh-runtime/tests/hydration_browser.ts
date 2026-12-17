import { browserFixture } from '../scripts/browser-fixture.ts';

const files = {
  'routes/(_islands)/Editor.tsx': `
    import {useState,useLayoutEffect,useRef} from 'preact/hooks';
    export default function Editor({label,adopt}) {
      const [value,change]=useState('');
      const [count,increment]=useState(0);
      const field=useRef(null);
      useLayoutEffect(()=>{
        if(adopt) change(field.current.value);
        document.body.dataset.ready='yes';
      },[]);
      return <section><label>{label}<input ref={field} value={value} onInput={e=>change(e.currentTarget.value)}/></label>
        <button onClick={()=>increment(n=>n+1)}>Count</button><output>{count}</output></section>;
    }`,
  'routes/index.tsx': `
    import Editor from './(_islands)/Editor.tsx';
    export default ({url}) => <main><Editor label="Draft" adopt={url.searchParams.has('adopt')}/></main>;`,
};

for (const control of [false, true]) {
  Deno.test(
    'controlled island before boot at 390 and 1440 px, ' +
      (control ? 'render negative control' : 'hydrate'),
    async () => {
      await browserFixture(
        files,
        `
      for (const width of [390,1440]) for(const adopt of (${control} ? [false] : [false,true])) {
        await page.setViewportSize({width,height:820});
        const gate=Promise.withResolvers();
        await page.route('**/*.js', async route=>{await gate.promise;await route.continue()});
        await page.goto(url+(adopt?'/?adopt':''),{waitUntil:'commit'});
        const field=page.locator('input');
        await field.pressSequentially('SO-10480');
        await field.evaluate(el=>{window.before=el;window.syntheticInputs=0;el.addEventListener('input',()=>window.syntheticInputs++);el.setSelectionRange(3,6)});
        const read=()=>field.evaluate(el=>[el===window.before,document.activeElement===el,el.value,el.selectionStart,el.selectionEnd]);
        const before=await read();
        assert.deepEqual(before,[true,true,'SO-10480',3,6]);
        gate.resolve();
        await page.waitForSelector('body[data-ready]');
        const after=await read();
        assert.deepEqual(after,${control} ? [true,true,'',0,0] : before);
        await page.click('button');
        await page.waitForFunction(()=>document.querySelector('output').textContent==='1');
        assert.equal(await page.textContent('output'),'1');
        const clicked=await read();
        assert.equal(clicked[0],true);
        assert.equal(clicked[2],adopt?'SO-10480':'');
        assert.equal(await page.evaluate(()=>window.syntheticInputs),0);
        console.log({width,adopt,after,clicks:1,clicked});
        await field.fill('New value');
        await page.click('button');
        assert.equal(await field.inputValue(),'New value');
        await page.unroute('**/*.js');
      }
    `,
        { control },
      );
    },
  );
}

Deno.test('a retained island receives partial props, keeps local state and unmounts exactly once', async () => {
  await browserFixture(
    {
      ...files,
      'routes/(_islands)/Editor.tsx': files['routes/(_islands)/Editor.tsx'].replace(
        "document.body.dataset.ready='yes';",
        'window.mounts=(window.mounts||0)+1;return ()=>{window.stops=(window.stops||0)+1};',
      ),
      'routes/index.tsx': `
      import {Partial} from '@netscript/fresh-runtime/runtime';
      import Editor from './(_islands)/Editor.tsx';
      export default ({url})=>{
        const label=url.searchParams.get('title')||'Draft';
        return <main f-client-nav>
          <a id="update" href="/?update" f-partial="/?title=Saved">Update</a>
          <a id="remove" href="/?remove" f-partial="/?title=Gone">Remove</a>
          <Partial name="panel">{label==='Gone'?<em>Gone</em>:<section><Editor key="shared-1" label={label}/></section>}</Partial>
        </main>
      }`,
    },
    `
    await page.goto(url);
    await page.fill('input','Changed');
    await page.click('button');
    await page.evaluate(()=>{window.original=document.querySelector('input')});
    await page.click('#update');
    await page.waitForFunction(()=>document.querySelector('label')?.textContent==='Saved');
    assert.deepEqual(await page.evaluate(()=>[window.original===document.querySelector('input'),window.mounts,window.stops||0]),[true,1,0]);
    assert.equal(await page.inputValue('input'),'Changed');
    assert.equal(await page.textContent('output'),'1');
    await page.click('button');
    assert.equal(await page.textContent('output'),'2');
    await page.click('#remove');
    await page.waitForSelector('em');
    assert.equal(await page.evaluate(()=>window.stops),1);
  `,
  );
});

Deno.test('append and prepend bind only new controls and replacement releases detached subscriptions', async () => {
  await browserFixture(
    {
      'routes/index.tsx': `
      import { Partial } from '@netscript/fresh-runtime/runtime';
      import { signal } from '@netscript/fresh-runtime/signals';
      import { add } from '@netscript/fresh-runtime/events';
      export default ({url})=>{
        const mode=url.searchParams.get('mode')||'replace';
        const count=signal(0);
        return <main f-client-nav>
          {['append','prepend','replace'].map(action=><a id={action} href={'/?'+action} f-partial={'/?mode='+action}>{action}</a>)}
          <Partial name="controls" mode={mode}>
            <button title={count} onClick={add(count,1)}>{mode}:{count}</button>
          </Partial>
        </main>;
      }`,
    },
    `
    await page.goto(url);
    await page.evaluate(()=>window.oldButton=document.querySelector('button'));
    await page.click('#append');
    await page.waitForSelector('button:nth-of-type(2)');
    await page.click('#prepend');
    await page.waitForSelector('button:nth-of-type(3)');
    await page.evaluate(()=>document.querySelectorAll('button').forEach(button=>button.click()));
    assert.deepEqual(await page.locator('button').allTextContents(),['prepend:1','replace:1','append:1']);
    await page.click('#replace');
    await page.waitForFunction(()=>document.querySelectorAll('button').length===1);
    assert.equal(await page.evaluate(()=>{window.oldButton.click();return window.oldButton.title}),'1');
    await page.click('button');
    assert.equal(await page.textContent('button'),'replace:1');
  `,
  );
});

Deno.test('swaps retain ancestor events and signals, connected layout effects and SVG namespaces', async () => {
  await browserFixture(
    {
      'routes/(_islands)/Measure.tsx': `
      import {useLayoutEffect,useRef,useState} from 'preact/hooks';
      export default function Measure({label,svg}){
        const ref=useRef(null);
        const [visible,show]=useState(false);
        useLayoutEffect(()=>{
          if(!svg)window.layout=[ref.current.isConnected,ref.current.getBoundingClientRect().width>0,label];
        },[label]);
        if(svg)return <g id="draw" onClick={()=>show(true)}>{visible?<circle r="5"/>:null}</g>;
        return <button ref={ref}>{label}</button>;
      }`,
      'routes/index.tsx': `
      import { Partial } from '@netscript/fresh-runtime/runtime';
      import { signal } from '@netscript/fresh-runtime/signals';
      import { add } from '@netscript/fresh-runtime/events';
      import Measure from './(_islands)/Measure.tsx';
      export default ({url})=>{
        const count=signal(0);
        return <main f-client-nav>
          <a id="swap" href="/?next" f-partial="/?next">Swap</a>
          <article title={count} onClick={add(count,1)}>
            <Partial name="panel"><section><Measure key="persist" label={url.search?'after':'before'}/></section></Partial>
          </article>
          <svg><Measure svg /></svg>
        </main>;
      }`,
    },
    `
    await page.goto(url);
    await page.click('button');
    assert.equal(await page.getAttribute('article','title'),'1');
    await page.click('#swap');
    await page.waitForFunction(()=>window.layout?.[2]==='after');
    await page.click('button');
    await page.dispatchEvent('#draw','click');
    await page.waitForSelector('circle',{state:'attached'});
    assert.deepEqual(await page.evaluate(()=>[document.querySelector('article').title,window.layout,
      document.querySelector('circle').namespaceURI]),['2',[true,true,'after'],'http://www.w3.org/2000/svg']);
  `,
  );
});
