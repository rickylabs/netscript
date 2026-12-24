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
    <h2 id="empty">order</h2>`,
  refunds: `<h1>Refunds</h1><p>Two people agree above 500 francs.</p>
    <h2 id="limits">Limits</h2><p>A member of the team refunds up to 500 francs alone.</p>`,
  'sign-in': '<h1>Sign in</h1><p>With your e-mail address.</p>',
  nothing: '<p>A page without a heading.</p>',
};

function page(name: string, key: string): string {
  const main = PAGES[name].replace('@', String(saves.get(key) ?? 0));
  return `<!doctype html><html lang="en"><head><title>${name} · Handbook</title></head>
    <body><nav aria-label="Breadcrumb"><ol><li><a href="/linked/refunds">Handbook</a></li>
    <li><span aria-current="page">${name}</span></li></ol></nav><main>${main}</main></body></html>`;
}

/** Answers `/linked/`. The key in the address keeps the tests apart. */
export function linkedPage(request: Request): Response | undefined {
  const { pathname, searchParams } = new URL(request.url);
  if (!pathname.startsWith('/linked/')) return undefined;
  const name = pathname.slice('/linked/'.length);
  const key = searchParams.get('key') ?? '';
  if (name === 'reads') return Response.json(reads.get(key) ?? []);
  if (name === 'save') {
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
  const cache = searchParams.get('cache');
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    ...(cache ? { 'cache-control': cache } : {}),
  };
  if (!Object.hasOwn(PAGES, name)) {
    return new Response(page('nothing', key), { status: 404, headers });
  }
  return new Response(page(name, key), { headers });
}
