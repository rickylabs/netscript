import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { Fragment, h } from 'preact';
import { Suspense } from 'preact/compat';
import { App, Head } from '@netscript/fresh-runtime';
import { signal } from '@netscript/fresh-runtime/signals';

async function suspend(id: string, controller = new AbortController()) {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  let retries = 0;
  const Item = Object.assign(({ title }: { title: string }) => h('b', null, title), {
    __FRESH_SERIALIZABLE_FUNCTION: { specifier: 'item', export: 'Item' },
  });
  const Later = () => {
    if (!ready) throw gate.promise;
    retries++;
    return h(
      Fragment,
      null,
      h(Head, null, h('title', null, 'later ' + id)),
      h(Item, { title: id }),
      h('input', { value: signal(id) }),
    );
  };
  const app = new App({
    stream: true,
    assets: { 'fresh/internal/client': '/' + id + '-boot.js', item: '/' + id + '-item.js' },
    createState: () => ({ secret: 'private-' + id }),
  }).route('/', {
    default: () =>
      h(
        'main',
        null,
        h(Head, null, h('title', null, 'early ' + id)),
        h(Suspense, { fallback: 'pending ' + id }, h(Later, null)),
      ),
  });
  const res = await app.fetch(new Request('https://example.org/', { signal: controller.signal }));
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  assertStringIncludes(first, '<head><title>early ' + id + '</title></head>');
  assertStringIncludes(first, 'pending ' + id);
  assert(!first.includes('later') && !first.includes('boot.js'));
  return {
    reader,
    first,
    retries: () => retries,
    resume() {
      ready = true;
      gate.resolve();
    },
    async rest() {
      let out = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        out += decoder.decode(value);
      }
      return out;
    },
  };
}

Deno.test('two real Suspense streams complete in reverse order with isolated late head, assets, state and binding IDs', async () => {
  const a = await suspend('alpha');
  const b = await suspend('beta');
  try {
    for (const [job, own, other] of [[b, 'beta', 'alpha'], [a, 'alpha', 'beta']] as const) {
      job.resume();
      const html = await job.rest();
      assertEquals(job.retries(), 1);
      for (
        const expected of [
          '<template data-fresh-head><title>later ' + own + '</title></template>',
          '<!--fresh-island:0-->',
          'props:{title:"' + own + '"}',
          'f-s="{&quot;value&quot;:0}"',
          '/' + own + '-boot.js',
          '/' + own + '-item.js',
        ]
      ) assertStringIncludes(html, expected);
      assert(!html.includes(other) && !html.includes('private-'));
      assertEquals(html.match(/boot as /g)?.length, 1);
      assert(html.endsWith('</script></body></html>'));
    }
  } finally {
    a.resume();
    b.resume();
  }
});

Deno.test('request abort and locked reader cancellation both abandon suspended work', async () => {
  for (const abort of [true, false]) {
    const controller = new AbortController();
    const job = await suspend('cancelled', controller);
    if (abort) {
      controller.abort(new Error('gone'));
      await assertRejects(job.rest, Error, 'gone');
    } else {
      const pending = job.rest();
      await job.reader.cancel('downstream');
      await pending;
    }
    job.resume();
    await Promise.resolve();
    assertEquals(job.retries(), 0);
  }
});
