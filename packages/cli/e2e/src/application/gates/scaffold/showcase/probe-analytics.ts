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
    for (const kind of ['axes', 'share', 'ranking']) {
      assert(
        report.includes(`data-chart="${kind}"`),
        `The ${days}-day report did not render ${kind}`,
      );
    }
    assert(!report.includes('not available'), `The report of ${days} days is not available`);
  }
  assert((await staff.html(site)).includes('/pricing'), 'The report does not show its pages');

  for (const days of [1, 30]) {
    const sources = await staff.html(`${site}?days=${days}&view=sources`);
    assert(
      sources.includes('Traffic sources') && sources.includes('data-chart="compare"') &&
        sources.includes('data-chart="hours"'),
      `The sources report for ${days} days is incomplete`,
    );
  }
  const live = await staff.html(`${site}/live`);
  assert(
    live.includes('data-chart="axes"') && live.includes('data-form="bars"'),
    'The live report did not render per-minute bars',
  );

  const other = /href="\/workspaces\/harbor-studio\/sites\/(\d+)"/.exec(
    await staff.html('/workspaces/harbor-studio'),
  )?.[1];
  assert(other, 'The second sample workspace has no site');
  assert(
    await statusOf(staff, `/workspaces/acme/sites/${other}`) === 404,
    'A workspace opened the site of another workspace',
  );

  // The same person is only a member of the second workspace.
  const funnels = `/workspaces/harbor-studio/sites/${other}/funnels`;
  const list = await staff.html(funnels);
  const funnel = new RegExp(`href="(${funnels}/\\d+)"`).exec(list)?.[1];
  assert(funnel && !list.includes('Add funnel'), 'A member does not see the list of funnels');
  const page = await staff.html(`${funnel}?days=90`);
  assert(page.includes('data-chart="funnel"'), 'The conversion chart did not render');
  const report = textOf(page);
  assert(/Home \/ \d+ 100%/.test(report), `The sample funnel has no visits: ${report}`);
  for (const page of [`${funnels}/new`, `${funnel}/edit`]) {
    assert(await redirectOf(staff, page) === funnels, `A member opened ${page}`);
  }
  await staff.submit(`${funnels}/new`, { name: 'Taken', match0: '/', match1: '/work' });
  assert(!(await staff.html(funnels)).includes('Taken'), 'A member added a funnel');
  await staff.submit(`${funnel}/edit`, { remove: 'yes' });
  assert(await statusOf(staff, funnel) === 200, 'A member removed a funnel');
}

/** An owner adds a funnel. The form corrects an address and keeps what was entered. */
async function addFunnel(owner: Visitor, funnels: string): Promise<string> {
  const steps = {
    name: 'Sign-up',
    match0: 'https://kestrel.example/?from=mail',
    kind1: 'pageview',
    match1: '/pricing/',
    kind2: 'event',
    match2: 'sign_up',
    label2: 'Signed up',
  };
  const mistakes: Record<string, string>[] = [{ name: '' }, { match1: 'pricing' }, {
    match1: '',
    match2: '',
  }, {
    more: 'yes',
  }];
  for (const wrong of mistakes) {
    assert(
      await owner.submit(`${funnels}/new`, { ...steps, ...wrong }) === null,
      `The form saved a funnel with ${JSON.stringify(wrong)}`,
    );
  }
  const funnel = await owner.submit(`${funnels}/new`, { ...steps, name: 'Draft' });
  assert(funnel && funnel.startsWith(`${funnels}/`), `No new funnel (${funnel})`);
  assert(await owner.submit(`${funnel}/edit`, steps) === funnel, 'The funnel was not saved again');
  const form = await owner.html(`${funnel}/edit`);
  for (const value of ['Sign-up', '/', '/pricing', 'sign_up', 'Signed up']) {
    assert(form.includes(`value="${value}"`), `The funnel did not keep ${value}`);
  }
  return funnel;
}

/** The live page, the own events and the funnel know the visit before the totals are counted. */
async function probeVisit(owner: Visitor, site: string, funnel: string): Promise<void> {
  const live = await eventually(
    () => owner.json(`${site}/live/report`) as Promise<{ recentEvents: unknown[] }>,
    ({ recentEvents }) => recentEvents.length === 3,
    'The events did not reach the live report',
  );
  assert(!JSON.stringify(live).includes('secret'), 'The live report has the query of an address');
  const now = textOf(await owner.html(`${site}/live`));
  for (const row of [/Visitors now 1 /, /Page views 2 /, / sign_up \/pricing Unknown Desktop/]) {
    assert(row.test(now), `The live page does not show ${row.source}: ${now}`);
  }
  for (const address of [`${site}/events`, `${site}/events?event=sign_up`]) {
    const latest = textOf(await owner.html(address));
    assert(/sign_up \/pricing plan: team Direct/.test(latest), `No own event: ${latest}`);
  }
  const wrong = textOf(await owner.html(`${site}/events?before=nothing`));
  assert(wrong.includes('These events do not exist'), `A wrong address has a list: ${wrong}`);
  const page = await owner.html(`${funnel}?days=1`);
  assert(textOf(page).includes('Conversion 100% '), 'The visit did not complete the funnel');
  // The chart repeats the counts. Check the visits lost in the steps table itself.
  const rows = Array.from(
    page.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi),
    ([row]) => textOf(row).trim(),
  );
  for (
    const row of [
      'Step Visits Of the first step Visits lost',
      '/ 1 100% First step',
      '/pricing 1 100% 0',
      'Signed up sign_up 1 100% 0',
    ]
  ) {
    assert(rows.includes(row), `The funnel table does not show "${row}": ${rows.join(' | ')}`);
  }
}

/** A visit ends at midnight in UTC. Shortly before, wait for the new day. */
async function stayInOneDay(): Promise<void> {
  const day = 24 * 60 * 60_000;
  const rest = day - Date.now() % day;
  if (rest < 3 * 60_000) await new Promise((resolve) => setTimeout(resolve, rest + 1000));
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

  const funnel = await addFunnel(owner, `${site}/funnels`);
  const stranger = await signIn(base, 'sam@example.com', '/workspaces');
  for (const path of [workspace, site, settings, `${site}/live/report`, funnel]) {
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
  const own = { name: 'sign_up', properties: { plan: 'team' } };
  const url = 'https://kestrel.example/pricing';
  assert(
    await send(JSON.stringify({ site: key, id: crypto.randomUUID(), url, ...own })) === 202,
    'An own event was refused',
  );
  await probeVisit(owner, site, funnel);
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
  const events = textOf(await owner.html(`${site}/events?days=1`));
  assert(/Change sign_up 1 100% New /.test(events), `No number of own events: ${events}`);
  assert(!report.includes('/elsewhere'), 'The report counts another domain');
  assert(!report.includes('secret'), 'The report shows the query of an address');

  assert(
    await owner.submit(`${funnel}/edit`, { remove: 'yes' }) === `${site}/funnels` &&
      await statusOf(owner, funnel) === 404,
    'The funnel could not be removed',
  );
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
  const changes: Record<string, string>[] = [
    { owner: person },
    { email: 'more@example.com', role: 'owner' },
  ];
  for (const form of changes) {
    assert(await guest.submit(members, form) === null, 'The service let a member change members');
  }
  const settings = `${workspace}/settings`;
  assert(
    await redirectOf(guest, settings) === workspace,
    'A member opened the settings of the workspace',
  );
  await guest.submit(settings, { name: 'Taken' });
  assert(!(await owner.html(workspace)).includes('Taken'), 'A member changed the name');

  assert(await owner.submit(members, { owner: person }) === members, 'The role did not change');
  assert(await guest.submit(settings, { name: `Hazel ${mark}` }) === settings, 'No new name');
  assert((await owner.html(workspace)).includes(`Hazel ${mark}`), 'The old name is still there');
  const owners = [...(await owner.html(members)).matchAll(/name="member" value="([^"]+)"/g)];
  const first = owners.map(([, id]) => id).find((id) => id !== person);
  assert(first, 'The page does not show both owners');
  assert(await owner.submit(members, { member: person }) === members, 'The role did not change');
  for (const action of ['remove', 'member']) {
    assert(
      await guest.submit(members, { [action]: first }) === null,
      'A former owner changed the other one',
    );
  }
  assert(await redirectOf(guest, settings) === workspace, 'A former owner still has the settings');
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
  await stayInOneDay();
  const seconds = await probeCollect(base, owner);
  console.log(
    JSON.stringify({
      gate: 'analytics.walkthrough',
      ok: true,
      access: 'members-only',
      people: ['invite', 'withdraw', 'accept', 'change-role', 'leave'],
      reports: ['today', '7 days', '30 days', '90 days'],
      collect: ['counted-once', 'own-domain-only', 'no-query', 'own-event'],
      live: 'before-the-totals',
      funnels: ['add', 'report', 'remove'],
      secondsToReport: seconds,
    }),
  );
}

if (import.meta.main) {
  const [appHost, appName] = Deno.args;
  if (!appHost || !appName) throw new Error('Expected apphost path and application name');
  await probeAnalytics(appHost, appName);
}
