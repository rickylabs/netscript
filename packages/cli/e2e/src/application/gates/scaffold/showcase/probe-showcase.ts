import { resolveResourceUrlsFromAppHost } from '../generated-app-endpoint.ts';
import { z } from 'zod';
import { probeProducts } from './probe-products.ts';
import { buyWithoutAccount, probeLastItem } from './probe-storefront.ts';
import {
  assert,
  createVisitor,
  eventually,
  redirectOf,
  visibleHtml,
  type Visitor,
} from './visitor.ts';

const orderRowsSchema = z.array(
  z.object({ id: z.string(), reference: z.string().regex(/^SO-/), status: z.string() }),
);
const recordsSchema = z.object({
  state: z.literal('ready'),
  total: z.literal(482),
  rows: z.array(
    z.object({ id: z.string(), reference: z.string().regex(/^SO-/), status: z.string() }),
  ).min(2),
});
/** Only content inside the actual stream activity panel proves order-event rendering. */
export function renderedOrderActivity(source: string, reference: string): boolean {
  const panel = visibleHtml(source).match(
    /<section\b[^>]*data-capability=["']streams["'][^>]*>[\s\S]*?<\/section>/,
  )?.[0] ?? '';
  return /data-capability-state=["']ready["']/.test(panel) &&
    [...panel.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/g)].some(([item]) =>
      item.includes(reference) && /\bupdated\b/.test(item)
    );
}

/** Sign in as a person does: ask for a code, read it in the local inbox and enter it. */
async function signIn(base: string, email: string, next: string): Promise<Visitor> {
  const visitor = createVisitor(base);
  const page = `/sign-in?${new URLSearchParams({ next })}`;
  assert(await visitor.submit(page, { email }) === page, 'The shop did not send a sign-in code');
  assert((await visitor.html(page)).includes(email), 'Sign-in did not ask for the code');
  const code = /Your code is (\d{6})/.exec(await visitor.html('/inbox'))?.[1];
  assert(code, 'The local inbox has no sign-in code');
  const wrong = code === '000000' ? '111111' : '000000';
  assert(await visitor.submit(page, { code: wrong }) === null, 'Sign-in accepted a wrong code');
  assert(await visitor.submit(page, { code }) === next, 'Sign-in refused its own code');
  return visitor;
}

/** Requests that another site, another computer or a forged link could send. */
async function probeForeignRequests(base: string): Promise<void> {
  const visitor = createVisitor(base);
  const status = async (path: string, init?: RequestInit) => {
    const response = await visitor.send(path, init);
    await response.body?.cancel();
    return response.status;
  };
  const form = {
    method: 'POST',
    headers: { origin: 'https://shop.example.com' },
    body: new URLSearchParams({ email: 'owner@example.com' }),
  };
  assert(await status('/sign-in', form) === 403, 'Sign-in accepted a form of another site');
  assert(await status('/inbox') === 200, 'The local inbox did not open');
  assert(
    await status('/inbox', { headers: { 'x-forwarded-for': '203.0.113.7' } }) === 404,
    'The local inbox opened through a proxy',
  );
  const tools = {
    method: 'POST',
    headers: { origin: new URL(base).origin, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  };
  const refused = await status('/api/assistant/mcp', tools);
  assert(refused === 401 || refused === 403, `A stranger reached the order tools (${refused})`);
}

/** The back office opens only for people who work for the seller. */
async function probeAccess(base: string): Promise<Visitor> {
  await probeForeignRequests(base);
  const stranger = createVisitor(base);
  const guarded = await redirectOf(stranger, '/admin/orders?status=paid');
  assert(
    guarded === '/sign-in?next=%2Fadmin%2Forders%3Fstatus%3Dpaid',
    `A visitor without a session reached the back office (${guarded})`,
  );
  assert(
    (await stranger.submit('/admin/orders/1/fulfil'))?.startsWith('/sign-in'),
    'A visitor without a session started a fulfilment',
  );
  const customer = await signIn(base, 'maya@example.com', '/admin/orders');
  const closed = await redirectOf(customer, '/admin/orders');
  assert(closed && closed.startsWith('/sign-in'), 'A customer reached the back office');
  assert(
    (await customer.html(closed)).includes('No access to the back office'),
    'A customer does not learn why the back office stays closed',
  );
  const former = await signIn(base, 'owner@example.com', '/admin/orders');
  const session = new Map(former.cookies);
  assert(await former.submit('/sign-out') === '/sign-in', 'Sign-out failed');
  for (const [name, value] of session) former.cookies.set(name, value);
  assert(
    (await redirectOf(former, '/admin/orders'))?.startsWith('/sign-in'),
    'A session still works after sign-out',
  );
  return await signIn(base, 'owner@example.com', '/admin');
}
/** Probe the exact documented user journey using real server-rendered pages and form actions. */
export async function probeShowcase(
  appHost: string,
  appName: string,
  projectName: string,
): Promise<void> {
  const urls = await resolveResourceUrlsFromAppHost(appHost, appName);
  assert(urls.length, 'Aspire did not publish the app endpoint');
  const base = urls[0]!;
  await eventually(
    () => createVisitor(base).html('/sign-in'),
    (source) => source.includes('Send code'),
    'The sign-in page did not render',
  );
  const staff = await probeAccess(base);
  const records = await eventually(
    async () => recordsSchema.parse(await staff.json('/admin/orders')),
    (value) => value.total === 482,
    'Seeded orders did not render',
  );
  assert(
    (await staff.html('/admin/orders')).includes('SO-10482'),
    'Orders table did not render its seeded reference',
  );
  for (
    const [path, content] of [['/admin/customers', 'Alpenhaus'], [
      '/admin/products',
      'Form oak chair',
    ]] as const
  ) {
    assert(
      (await staff.html(path)).includes(content),
      `${path}: saved catalogue content did not render`,
    );
  }
  const overview = await staff.html('/admin?days=90');
  for (const text of ['Refund rate', 'Needs attention', 'Best sellers', 'Background jobs']) {
    assert(overview.includes(text), `The overview does not show "${text}"`);
  }
  assert(!overview.includes('not available'), 'The figures of the overview are not available');
  const assistant = await staff.html('/admin/ai');
  const credentialPresent = [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_OAUTH_TOKEN',
    'OPENAI_API_KEY',
  ]
    .some((name) => Boolean(Deno.env.get(name)?.trim()));
  if (!credentialPresent) {
    assert(
      assistant.includes('Connect your AI provider'),
      'The no-key assistant did not render its provider connection state',
    );
  }
  const streamUrls = await resolveResourceUrlsFromAppHost(appHost, 'streams');
  assert(streamUrls.length, 'Aspire did not publish the ordinary streams resource');
  const privateRead = await fetch(
    new URL(
      `/v1/stream/netscript/assistant/${projectName}/${appName}/chat/anonymous-probe`,
      streamUrls[0],
    ),
    {
      signal: AbortSignal.timeout(5000),
    },
  );
  await privateRead.body?.cancel();
  assert(
    privateRead.status === 401 || privateRead.status === 403,
    'Private chat streams allowed an anonymous read',
  );
  for (const action of ['fulfil', 'webhook']) {
    // The job can change every order, so the app must first ask whether this person can see it.
    const refused = await staff.send(`/admin/orders/999999/${action}`, {
      method: 'POST',
      headers: { origin: new URL(base).origin },
    });
    await refused.body?.cancel();
    assert(refused.status === 404, `${action}: staff started a job for an order they cannot see`);
  }
  // One order comes from the storefront, so the walk-through follows it to the delivery.
  const purchase = await buyWithoutAccount(base);
  const sold = z.object({ rows: orderRowsSchema }).parse(
    await staff.json(`/admin/orders?search=${purchase.reference}`),
  );
  assert(sold.rows.length === 1, 'The order of a visitor did not reach the back office');
  const candidates = sold.rows;
  for (const status of ['pending', 'awaiting_payment', 'paid']) {
    const page = await staff.json(`/admin/orders?status=${status}`);
    candidates.push(...z.object({ rows: orderRowsSchema }).parse(page).rows);
    if (candidates.length >= 2) break;
  }
  assert(candidates.length >= 2, 'The seeded sample needs two orders eligible for fulfilment');
  for (const [index, action] of ['fulfil', 'webhook'].entries()) {
    const order = candidates[index]!;
    const detail = await staff.html(`/admin/orders/${order.id}`);
    assert(
      detail.includes('Order items') && detail.includes('Order journey'),
      'Order detail did not render its commerce extensions',
    );
    assert(
      await staff.submit(`/admin/orders/${order.id}/${action}`) === `/admin/orders/${order.id}`,
      `${action}: expected the same-origin form redirect`,
    );
    const completed = await eventually(
      () => staff.html(`/admin/orders/${order.id}`),
      (source) =>
        /data-order-worker=["']completed["']/.test(source) &&
        /data-order-saga=["']completed["']/.test(source),
      `${action}: real worker execution and saga completion did not render`,
    );
    const journey = completed.match(
      /<section\b[^>]*data-order-saga=["']completed["'][^>]*>[\s\S]*?<\/section>/,
    )?.[0] ?? '';
    assert(
      (journey.match(/<time\b/g) ?? []).length === 3,
      'Every saga step must render its persisted timestamp',
    );
    assert(
      completed.includes('aria-valuenow="100"'),
      'Completed fulfilment must render 100% progress',
    );
    for (const step of ['Order accepted', 'Payment confirmed', 'Shipped to customer']) {
      assert(completed.includes(step), `Missing saga step: ${step}`);
    }
    await eventually(
      async () => {
        const page = await staff.json(
          `/admin/orders?search=${encodeURIComponent(order.reference)}`,
        );
        return z.object({ rows: orderRowsSchema }).parse(page).rows;
      },
      (rows) => rows.some((row) => row.id === order.id && row.status === 'shipped'),
      `${action}: the saved order never became shipped`,
    );
    const overview = await eventually(
      () => staff.html('/admin'),
      (source) => renderedOrderActivity(source, order.reference),
      `${action}: stream-linked order activity did not render`,
    );
    assert(overview.includes('updated'), 'Activity must contain a committed order update');
  }
  assert(
    (await purchase.visitor.html(purchase.address)).includes('Shipped'),
    'The customer does not see that the order was shipped',
  );
  await probeLastItem(base, staff);
  await probeProducts(base, staff);
  console.log(
    JSON.stringify({
      gate: 'showcase.walkthrough',
      ok: true,
      access: 'staff-only',
      seededOrders: records.total,
      catalogue: 'rendered',
      checkout: ['placed', 'declined', 'sold-out', 'refunded'],
      products: ['changed', 'added'],
      worker: 'completed',
      saga: ['order', 'payment', 'shipping'],
      webhook: 'executed',
      activity: 'stream-rendered',
      assistant: credentialPresent ? 'configured-state' : 'connect-provider',
      privateStreams: 'anonymous-denied',
    }),
  );
}

if (import.meta.main) {
  const [appHost, appName, projectName] = Deno.args;
  if (!appHost || !appName || !projectName) {
    throw new Error('Expected apphost path, application name and project name');
  }
  await probeShowcase(appHost, appName, projectName);
}
