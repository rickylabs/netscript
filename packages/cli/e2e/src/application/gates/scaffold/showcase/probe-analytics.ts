/** The documented way through the analytics starter, with rendered pages and their forms. */
import { resolveResourceUrlsFromAppHost } from '../generated-app-endpoint.ts';
import { probeSignInRequests, signIn } from './probe-sign-in.ts';
import { assert, createVisitor, eventually, redirectOf, type Visitor } from './visitor.ts';

const BROWSER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

/** The text of a page, with one space between two parts. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

async function statusOf(visitor: Visitor, path: string): Promise<number> {
  const response = await visitor.send(path);
  await response.body?.cancel();
  return response.status;
}

/** The sample workspace shows its reports, and nobody sees a site through another workspace. */
async function probeReports(staff: Visitor): Promise<void> {
  const sites = await staff.html('/workspaces/acme');
  const site = /href="(\/workspaces\/acme\/sites\/\d+)"/.exec(sites)?.[1];
  assert(sites.includes('acme.example') && site, 'The sites of the sample workspace are missing');
  for (const days of [1, 7, 30, 90]) {
    const report = await staff.html(`${site}?days=${days}`);
    for (const text of ['Visitors', 'Bounce rate', 'Sources', 'Countries', 'Browsers']) {
      assert(report.includes(text), `The report of ${days} days does not show "${text}"`);
    }
    assert(!report.includes('not available'), `The report of ${days} days is not available`);
  }
  assert((await staff.html(site)).includes('/pricing'), 'The report does not show its pages');

  const other = /href="\/workspaces\/harbor-studio\/sites\/(\d+)"/.exec(
    await staff.html('/workspaces/harbor-studio'),
  )?.[1];
  assert(other, 'The second sample workspace has no site');
  assert(
    await statusOf(staff, `/workspaces/acme/sites/${other}`) === 404,
    'A workspace opened the site of another workspace',
  );
}

/** The report counts an event of the new website once, and only for its own domain. */
async function probeCollect(base: string, owner: Visitor): Promise<number> {
  const name = `Kestrel ${crypto.randomUUID().slice(0, 8)}`;
  const workspace = await owner.submit('/workspaces', { name });
  assert(
    workspace && workspace.startsWith('/workspaces/kestrel-'),
    `No new workspace (${workspace})`,
  );
  const refused = await owner.submit(`${workspace}/sites/new`, {
    domain: 'not a domain',
    name: '',
  });
  assert(refused === null, 'A site without a domain was saved');
  const settings = await owner.submit(`${workspace}/sites/new`, {
    domain: 'https://www.kestrel.example/about',
    name: '',
  });
  assert(settings && settings.startsWith(`${workspace}/sites/`), `No new site (${settings})`);
  const key = /data-site=(?:"|&quot;)([^"&]+)/.exec(await owner.html(settings))?.[1];
  assert(key, 'The settings do not show the line for the website');
  const site = settings.replace('/settings', '');

  const stranger = await signIn(base, 'sam@example.com', '/workspaces');
  for (const path of [workspace, site, settings]) {
    assert(await statusOf(stranger, path) === 404, `${path} opened for somebody without access`);
  }

  const collect = new URL('/api/collect', base);
  const script = await fetch(new URL('/collect.js', base));
  assert(
    script.ok && (await script.text()).includes('/api/collect'),
    'The app does not serve the script for websites',
  );
  const asked = await fetch(collect, { method: 'OPTIONS' });
  assert(
    asked.status === 204 && asked.headers.get('access-control-allow-origin') === '*',
    'A browser may not send events from another address',
  );
  const send = async (body: BodyInit) => {
    const response = await fetch(collect, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://kestrel.example',
        'user-agent': BROWSER,
      },
      body,
    });
    await response.body?.cancel();
    return response.status;
  };
  const twice = crypto.randomUUID();
  for (
    const [id, url] of [
      [twice, 'https://kestrel.example/'],
      [twice, 'https://kestrel.example/'],
      [crypto.randomUUID(), 'https://kestrel.example/pricing?token=secret'],
      [crypto.randomUUID(), 'https://other.example/elsewhere'],
    ]
  ) {
    assert(await send(JSON.stringify({ site: key, id, url })) === 202, `${url} was refused`);
  }
  assert(await send('{') === 400, 'The endpoint accepted a broken event');
  // A stream has no length in its header, and each of these characters has four bytes.
  const large = new Blob(['𝌆'.repeat(10_000)]).stream();
  assert(await send(large) === 413, 'The endpoint accepted a large body');

  const started = Date.now();
  const report = await eventually(
    async () => textOf(await owner.html(`${site}?days=1`)),
    (text) => /Page views 2 /.test(text) && text.includes('/pricing'),
    'The events did not reach the report',
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  // One person opened two pages in one visit, and came without a referrer.
  for (
    const row of [
      /Visitors 1 None yesterday/,
      /Bounce rate 0% None yesterday/,
      /Time per visit \d+s None yesterday/,
      /Page Views Share Change (\/ 1 50% New \/pricing 1 50% New|\/pricing 1 50% New \/ 1 50% New) /,
      /Source Visits Share Change Direct 1 100% New /,
      /Device Visits Share Change Desktop 1 100% New /,
      /Browser Visits Share Change Chrome 1 100% New /,
    ]
  ) {
    assert(row.test(report), `The report does not show ${row.source}: ${report}`);
  }
  assert(!report.includes('/elsewhere'), 'The report counts another domain');
  assert(!report.includes('secret'), 'The report shows the query of an address');

  assert(
    await owner.submit(settings, { remove: 'yes' }) === workspace,
    'The site could not be removed',
  );
  assert(await statusOf(owner, site) === 404, 'A removed site still has a report');
  return seconds;
}

/** An owner invites somebody, and only the owner can change who belongs to the workspace. */
async function probePeople(base: string, owner: Visitor): Promise<void> {
  const mark = crypto.randomUUID().slice(0, 8);
  const workspace = await owner.submit('/workspaces', { name: `Rowan ${mark}` });
  assert(workspace, 'No new workspace');
  const members = `${workspace}/members`;
  const email = `guest-${mark}@example.com`;
  assert(await owner.submit(members, { email: 'nobody' }) === null, 'A wrong address was invited');
  for (const address of [email, `other-${mark}@example.com`]) {
    assert(
      await owner.submit(members, { email: address, role: 'member' }) === members,
      'The invitation was not saved',
    );
  }
  const invitations = await owner.html(members);
  const withdraw = /name="revoke" value="(\d+)"[^>]*other-/.exec(invitations)?.[1];
  assert(invitations.includes(email) && withdraw, 'The page does not show the open invitations');
  assert(await owner.submit(members, { revoke: withdraw }) === members, 'An invitation stayed');
  assert(!(await owner.html(members)).includes('other-'), 'A withdrawn invitation is still open');

  const guest = await signIn(base, email, '/workspaces');
  assert(await statusOf(guest, members) === 404, 'An invitation opened the workspace by itself');
  const invitation = /name="invitation" value="(\d+)"/.exec(await guest.html('/workspaces'))?.[1];
  assert(invitation, 'The invited person does not see the invitation');
  assert(
    await guest.submit('/workspaces', { invitation }) === workspace,
    'The invitation could not be accepted',
  );
  const person = /name="owner" value="([^"]+)"/.exec(await owner.html(members))?.[1];
  assert(person, 'The owner cannot change the role of the new member');
  assert(!(await guest.html(members)).includes('name="owner"'), 'A member can change roles');
  for (const form of [{ owner: person }, { email: 'more@example.com', role: 'owner' }]) {
    assert(await guest.submit(members, form) === null, 'The service let a member change members');
  }
  const settings = `${workspace}/settings`;
  assert(
    await redirectOf(guest, settings) === workspace,
    'A member opened the settings of the workspace',
  );
  assert(await guest.submit(settings, { name: 'Taken' }) === null, 'A member changed the name');

  assert(await owner.submit(members, { owner: person }) === members, 'The role did not change');
  assert(await guest.submit(settings, { name: `Hazel ${mark}` }) === settings, 'No new name');
  assert((await owner.html(workspace)).includes(`Hazel ${mark}`), 'The old name is still there');
  assert(await owner.submit(members, { member: person }) === members, 'The role did not change');
  assert(
    await guest.submit(members, { remove: person }) === '/workspaces',
    'A member could not leave the workspace',
  );
  assert(await statusOf(guest, workspace) === 404, 'A former member still sees the workspace');
}

export async function probeAnalytics(appHost: string, appName: string): Promise<void> {
  const [base] = await resolveResourceUrlsFromAppHost(appHost, appName);
  assert(base, 'Aspire did not publish the app endpoint');
  await eventually(
    () => createVisitor(base).html('/sign-in'),
    (source) => source.includes('Send code'),
    'The sign-in page did not render',
  );
  await probeSignInRequests(base);
  const guarded = await redirectOf(createVisitor(base), '/workspaces/acme');
  assert(
    guarded === '/sign-in?next=%2Fworkspaces%2Facme',
    `A visitor without a session reached a workspace (${guarded})`,
  );
  const owner = await signIn(base, 'owner@example.com', '/workspaces/acme');
  await probeReports(owner);
  await probePeople(base, owner);
  const seconds = await probeCollect(base, owner);
  console.log(
    JSON.stringify({
      gate: 'analytics.walkthrough',
      ok: true,
      access: 'members-only',
      people: ['invite', 'withdraw', 'accept', 'change-role', 'leave'],
      reports: ['today', '7 days', '30 days', '90 days'],
      collect: ['counted-once', 'own-domain-only', 'no-query'],
      secondsToReport: seconds,
    }),
  );
}

if (import.meta.main) {
  const [appHost, appName] = Deno.args;
  if (!appHost || !appName) throw new Error('Expected apphost path and application name');
  await probeAnalytics(appHost, appName);
}
