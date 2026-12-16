import { browserFixture } from '../scripts/browser-fixture.ts';

const files = {
  'routes/(_islands)/Editor.tsx': `
    import {useState,useLayoutEffect} from 'preact/hooks';
    export default function Editor({label}) {
      const [value,change]=useState('');
      const [count,increment]=useState(0);
      useLayoutEffect(()=>{document.body.dataset.ready='yes'},[]);
      return <section><label>{label}<input value={value} onInput={e=>change(e.currentTarget.value)}/></label>
        <button onClick={()=>increment(n=>n+1)}>Count</button><output>{count}</output></section>;
    }`,
  'routes/index.tsx': `
    import Editor from './(_islands)/Editor.tsx';
    export default () => <main><Editor label="Draft"/></main>;`,
};

for (const control of [false, true]) {
  Deno.test(
    'controlled island before boot at 390 and 1440 px, ' +
      (control ? 'render negative control' : 'hydrate'),
    async () => {
      await browserFixture(
        files,
        `
      for (const width of [390,1440]) {
        await page.setViewportSize({width,height:820});
        const gate=Promise.withResolvers();
        await page.route('**/*.js', async route=>{await gate.promise;await route.continue()});
        await page.goto(url,{waitUntil:'commit'});
        const field=page.locator('input');
        await field.pressSequentially('SO-10480');
        await field.evaluate(el=>{window.before=el;el.setSelectionRange(3,6)});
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
        console.log({width,after,clicks:1});
        await page.unroute('**/*.js');
      }
    `,
        { control },
      );
    },
  );
}
