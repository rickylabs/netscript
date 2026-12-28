/** The pages behind the links of the link preview fixture, and a list of who read them. */
interface Read {
  readonly page: string;
  readonly by: string;
}

const reads = new Map<string, Read[]>();
const saves = new Map<string, number>();

const LONG = 'A parcel that has not moved for two days gets a yellow mark in the list, ' +
  'and the customer sees the same mark in the message that we send in the evening, '
    .repeat(6) +
  'and that is all.';

const PAGES: Readonly<Record<string, string>> = {
  orders: `<h1>Orders</h1><p>An order keeps its number. Saved @ times.</p>
    <h2 id="states">States of an <code>order</code><a href="#states">#</a></h2>
    <p>An order is <code>open</code> until its payment arrives. Then it is paid.</p>
    <h2 id="checks">Checks</h2>
    <ul><li>The payment has arrived.</li><li>The <code>sku</code> is right</li><li>Signed</li></ul>
    <h2 id="create">Create</h2>
    <pre><code>
      const order = await orders.create({
        lines: 2,
      });
</code></pre><p>The service checks the stock.</p>
    <h2 id="late">Late</h2><p>${LONG}</p>
    <h2 id="cards">Cards</h2><ul><li><div>SO-1</div><div>Open</div></li></ul>
    <h2 id="escaped">Written by a customer</h2>
    <p>&lt;img src=x onerror="document.title='broken'"&gt; is a text.</p>
    <h2 id="japanese">Japanese</h2>
    <p>${'注文は支払いが届くまで開いています'.repeat(12)}。${
    '支払いが届くと完了です'.repeat(12)
  }。</p>
    <h2 id="address">Address</h2><p>https://example.com/${'orders'.repeat(120)}</p>
    <h2 id="empty">order</h2>`,
  refunds: `<h1>Refunds</h1><p>Two people agree above 500 francs.</p>
    <h2 id="limits">Limits</h2><p>A member of the team refunds up to 500 francs alone.</p>
    <h2 id="sample">Sample</h2><pre><code class="hljs"><span class="hljs-keyword">const</span> ${
    'order'.repeat(20)
  } = <span class="hljs-number">1</span>;</code></pre>`,
  'sign-in': '<h1>Sign in</h1><p>With your e-mail address.</p>',
  nothing: '<p>A page without a heading.</p>',
  moved: '<h1>Moved</h1><p>The address has a slash now.</p>',
  styled: `<h1>Styled</h1><p>With a style of its own.</p>
    <link rel="stylesheet" href="/linked/page.css?key=@key">
    <link rel="stylesheet" href="http://localhost:1/other.css">`,
  data: '<h1>Data</h1><p>A file for a program.</p>',
};

function page(name: string, key: string): string {
  const main = PAGES[name].replace('@key', key).replace('@', String(saves.get(key) ?? 0));
  // The style of a theme that is not picked has no address.
  return `<!doctype html><html lang="en"><head><title>${name} · Handbook</title>
    <link rel="stylesheet" href=""></head>
    <body><nav aria-label="Breadcrumb"><ol><li><a href="/linked/refunds">Handbook</a></li>
    <li><span aria-current="page">${name}</span></li></ol></nav><main>${main}</main></body></html>`;
}

/** Answers `/linked/`. The key in the address keeps the tests apart. */
export async function linkedPage(request: Request): Promise<Response | undefined> {
  const { pathname, searchParams } = new URL(request.url);
  if (!pathname.startsWith('/linked/')) return undefined;
  const path = pathname.slice('/linked/'.length);
  const name = path.replace(/(?:\/|\.html)$/, '');
  const key = searchParams.get('key') ?? '';
  if (name === 'reads') return Response.json(reads.get(key) ?? []);
  // An island can also save to the address of a page.
  if (name === 'save' || request.method === 'POST') {
    saves.set(key, (saves.get(key) ?? 0) + 1);
    return new Response(null, { status: 204 });
  }
  const by = request.headers.get('sec-fetch-dest') === 'empty' &&
      !request.headers.has('sec-purpose')
    ? 'script'
    : 'browser';
  reads.set(key, [...reads.get(key) ?? [], { page: name, by }]);
  if (name === 'account') {
    return new Response(null, {
      status: 302,
      headers: { location: `/linked/sign-in?key=${key}` },
    });
  }
  if (name === 'page.css') {
    // The server is busy the first time.
    const isFirst = reads.get(key)!.filter((read) => read.page === name).length === 1;
    const headers = { 'content-type': 'text/css', 'cache-control': 'no-cache' };
    return new Response('h1 { color: teal; }', isFirst ? { status: 503 } : { headers });
  }
  if (path === 'moved') return Response.redirect(request.url.replace('moved', 'moved/'), 302);
  if (name === 'away') {
    return new Response(null, {
      status: 302,
      headers: { location: searchParams.get('to') ?? '/' },
    });
  }
  const headers = new Headers({
    'content-type': name === 'data' ? 'application/json' : 'text/html; charset=utf-8',
  });
  const [cache, age, wait] = ['cache', 'age', 'wait'].map((field) => searchParams.get(field));
  if (cache) headers.set('cache-control', cache);
  if (age) headers.set('age', age);
  // The page is as it was when the request arrived.
  const body = Object.hasOwn(PAGES, name) ? page(name, key) : undefined;
  if (wait) await new Promise((resolve) => setTimeout(resolve, Number(wait)));
  return body
    ? new Response(body, { headers })
    : new Response(page('nothing', key), { status: 404, headers });
}
