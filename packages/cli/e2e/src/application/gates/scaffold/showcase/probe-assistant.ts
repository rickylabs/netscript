/** The documented way through the assistant starter, with the test model and without JavaScript. */
import { fromFileUrl } from '@std/path';
import { resolveResourceUrlsFromAppHost } from '../generated-app-endpoint.ts';
import { probeSignInRequests, signIn } from './probe-sign-in.ts';
import { assert, createVisitor, eventually, redirectOf, type Visitor } from './visitor.ts';

/** The text of a page, with one space between two parts. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const read = async (visitor: Visitor, path: string) => textOf(await visitor.html(path));

async function statusOf(visitor: Visitor, path: string): Promise<number> {
  const response = await visitor.send(path);
  await response.body?.cancel();
  return response.status;
}

/** Send a form that the app refuses. Returns the page with the reason and the entered text. */
async function refusedPage(
  visitor: Visitor,
  base: string,
  path: string,
  fields: Record<string, string>,
): Promise<string> {
  const response = await visitor.send(path, {
    method: 'POST',
    headers: { origin: new URL(base).origin },
    body: new URLSearchParams(fields),
  });
  assert(response.status === 200, `${path} answered ${response.status} to a wrong form`);
  return await response.text();
}

/** Start a chat. Returns the address of its page. */
async function ask(visitor: Visitor, message: string): Promise<string> {
  const address = await visitor.submit('/chat', { message });
  assert(
    address !== null && address.startsWith('/chat/'),
    `No new chat for "${message}" (${address})`,
  );
  return address.replace(/#.*/, '');
}

const answered = (visitor: Visitor, chat: string, text: string) =>
  eventually(
    () => read(visitor, chat),
    (page) => page.includes(text),
    `The chat does not show "${text}"`,
  );

/** The address of the live answer, as the open page uses it. */
async function liveAddress(visitor: Visitor, chat: string): Promise<string> {
  const response = await visitor.send(chat);
  const address = /\/chat\/[0-9a-f-]+\/turns\/[0-9a-f-]+\/stream/.exec(await response.text())?.[0];
  assert(address, 'The page of an open answer does not follow it');
  return address;
}

/** Follow the same HTML changes as the open page. A network chunk can split or join events. */
async function* follow(visitor: Visitor, live: string): AsyncGenerator<string> {
  const response = await visitor.send(live);
  assert(response.ok && response.body, `The live answer returned ${response.status}`);
  let pending = '';
  let html = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const events = (pending + chunk).split('\n\n');
    pending = events.pop()!;
    for (const event of events) {
      if (event === 'event: end\ndata: {}') return;
      const data = /^event: change\ndata: (.*)$/.exec(event)?.[1];
      assert(data, `Unexpected event in a live answer: ${event}`);
      const change = JSON.parse(data) as { from: number; html: string };
      html = html.slice(0, change.from) + change.html;
      const text = textOf(html).trim();
      if (text) yield text;
    }
  }
  throw new Error('The live answer closed without an end event');
}

/** The text arrives while the worker writes it, also after a reload in the middle. */
async function probeLiveAnswer(visitor: Visitor, stranger: Visitor, base: string): Promise<number> {
  const chat = await ask(visitor, 'What can you do?');
  const live = await liveAddress(visitor, chat);
  const foreign = await (await stranger.send(live)).text();
  // The page of a person without access loads again, which shows that the chat does not exist.
  assert(foreign === 'event: reload\ndata: {}\n\n', `A stranger can follow an answer: ${foreign}`);
  const opened = follow(visitor, live);
  const first = await opened.next();
  assert(!first.done, 'The answer ended before any text arrived');
  const reload = async () => Array.fromAsync(follow(visitor, await liveAddress(visitor, chat)));
  const [rest, changesAfterReload] = await Promise.all([Array.fromAsync(opened), reload()]);
  const changes = [first.value, ...rest];
  const text = changes.at(-1)!;
  assert(changes.length > 3, `The answer came in ${changes.length} parts`);
  assert(first.value !== text, 'The first event already contained the whole answer');
  assert(text.includes('to switch to a live model'), `Another live answer: ${text}`);
  assert(changesAfterReload.at(-1) === text, 'A reload loses or repeats a part of the answer');
  const page = await answered(visitor, chat, text);
  assert(page.includes('Local test model'), 'The answer does not name its model');
  const expired = await createVisitor(base).send(live, {
    headers: { accept: 'text/event-stream' },
  });
  assert(
    expired.headers.get('content-type') === 'text/event-stream' &&
      await expired.text() === 'event: reload\ndata: {}\n\n',
    'A signed-out browser keeps trying to follow the answer',
  );
  for (
    const address of [
      live.replace(chat, `/chat/${crypto.randomUUID()}`),
      `${chat}/turns/missing/stream`,
    ]
  ) {
    const other = await visitor.send(address);
    assert(await other.text() === 'event: reload\ndata: {}\n\n', 'The stream ignored the address');
    const stop = await visitor.send(address.replace('/stream', '/stop'), {
      method: 'POST',
      headers: { origin: new URL(base).origin },
    });
    await stop.body?.cancel();
    assert(stop.status === 404, `Stop ignored the address (${stop.status})`);
  }
  return changes.length;
}

/** An answer that the person stops keeps its text and can be asked for again. */
async function probeStop(visitor: Visitor, base: string): Promise<void> {
  const chat = await ask(visitor, 'What else can you do?');
  const live = await liveAddress(visitor, chat);
  const busy = await refusedPage(visitor, base, chat, { message: 'And now?' });
  assert(
    busy.includes('An answer is already on its way') && busy.includes('And now?'),
    'A second message during an answer is lost',
  );
  const stopped = await visitor.send(live.replace('/stream', '/stop'), {
    method: 'POST',
    headers: { origin: new URL(base).origin },
  });
  await stopped.body?.cancel();
  assert(stopped.status === 204, `The stop was refused (${stopped.status})`);
  await answered(visitor, chat, 'You stopped this answer.');
  const turn = /name="retry"[^>]*value="([^"]+)"/.exec(await visitor.html(chat))?.[1];
  assert(turn, 'A stopped answer cannot be tried again');
  assert(await visitor.submit(chat, { retry: turn }), 'The second try was refused');
  await answered(visitor, chat, 'to switch to a live model');
}

/** The assistant only proposes a change. The person decides, and only once. */
async function probeApproval(visitor: Visitor, base: string): Promise<void> {
  const title = `garden ${crypto.randomUUID().slice(0, 8)}`;
  const propose = async () => {
    const chat = await ask(visitor, `Save a note about ${title}.`);
    await answered(visitor, chat, 'It takes effect when you approve it');
    const action = /name="approve"[^>]*value="([^"]+)"/.exec(await visitor.html(chat))?.[1];
    assert(action, 'The chat has no proposal');
    return { chat, action };
  };
  const notes = `/notes?${new URLSearchParams({ search: title })}`;
  const first = await propose();
  const home = await visitor.html('/chat');
  const resume = /href="(\/chat\/[^"#]+)#(turn-[\da-f-]+)"/i.exec(home);
  assert(resume, 'New chat needs a direct link to the proposal');
  assert(
    (await visitor.html(resume[1])).includes(`id="${resume[2]}"`),
    'The approval link misses its turn',
  );
  assert(
    (await read(visitor, notes)).includes('No note with'),
    'A note was saved without approval',
  );
  assert((await read(visitor, '/approvals')).includes(title), 'The approvals miss a proposal');
  assert(await visitor.submit(first.chat, { refuse: first.action }), 'It could not be refused');
  const late = await refusedPage(visitor, base, first.chat, { approve: first.action });
  assert(late.includes('already been decided'), 'A refused proposal was approved');
  // Another tab still has the original controls. Refresh both the turn and the sidebar.
  const stale = await visitor.send(`${first.chat}/changes`, {
    method: 'POST',
    headers: { origin: new URL(base).origin, 'Fresh-Partial': 'true' },
    body: new URLSearchParams({ approve: first.action }),
  });
  const partial = await stale.text();
  assert(
    stale.status === 422 && partial.includes('already been decided') &&
      partial.includes('fresh-partial:replace:turn-') &&
      partial.includes('fresh-partial:replace:approval-count') &&
      !partial.includes('name="approve"'),
    'A stale decision did not refresh its turn and approval count',
  );
  assert((await read(visitor, notes)).includes('No note with'), 'A refused note was saved');

  const second = await propose();
  assert(await visitor.submit('/approvals', { approve: second.action }), 'No approval');
  assert((await read(visitor, second.chat)).includes('Open the note'), 'The chat misses the note');
  assert(!(await read(visitor, notes)).includes('No note with'), 'The approved note is missing');
  assert(await visitor.submit(`${second.chat}/edit`, { title: 'Garden' }), 'No new title');
  assert(await visitor.submit(`${second.chat}/edit`, { remove: 'yes' }), 'The chat stayed');
  assert(await statusOf(visitor, second.chat) === 404, 'A deleted chat still opens');
}

/** A note keeps the text of a person when somebody else has changed it in the meantime. */
async function probeNotes(visitor: Visitor, base: string): Promise<void> {
  const version = (html: string) => {
    const field = /<input[^>]*name="version"[^>]*>/.exec(html)?.[0] ?? '';
    return /value="([^"]*)"/.exec(field)?.[1] ?? '';
  };
  const note = await visitor.submit('/notes/new', {
    title: 'Packing list',
    body: 'Socks and a **charger**\n\n<script>alert(1)</script>',
  });
  assert(note !== null && note.startsWith('/notes/'), `No new note (${note})`);
  const response = await visitor.send(note);
  const page = await response.text();
  assert(page.includes('<strong'), 'The note does not show its Markdown');
  assert(!page.includes('<script>alert(1)'), 'The note runs a script of its text');

  const opened = version(await visitor.html(`${note}/edit`));
  assert(
    await visitor.submit(`${note}/edit`, { title: 'Bags', body: 'One', version: opened }),
    'The note was not saved',
  );
  const mine = { title: 'Bags', body: 'My own text', version: opened };
  const conflict = await refusedPage(visitor, base, `${note}/edit`, mine);
  assert(
    conflict.includes('This note has changed since you opened it') && conflict.includes(mine.body),
    'An old form replaced a newer note, or lost its text',
  );
  assert(
    await visitor.submit(`${note}/edit`, { ...mine, version: version(conflict) }),
    'The note was not saved after the conflict',
  );
  assert((await read(visitor, note)).includes(mine.body), 'The saved text is missing');
  assert(await visitor.submit(`${note}/edit`, { remove: 'yes' }), 'The note stayed');
  assert(await statusOf(visitor, note) === 404, 'A deleted note still opens');
}

/** A task sends its message to the assistant, here at once. */
async function probeTask(visitor: Visitor, base: string): Promise<void> {
  const task = {
    title: `Report ${crypto.randomUUID().slice(0, 8)}`,
    message: 'Find my notes about the launch.',
    timeOfDay: '08:15',
    timezone: 'Europe/Zurich',
  };
  const past = { ...task, kind: 'once', runDate: '2020-01-01' };
  const refused = await refusedPage(visitor, base, '/tasks/new', past);
  assert(
    refused.includes('This time has passed') && refused.includes(task.title),
    'A task in the past was saved, or its form lost the text',
  );
  assert(
    await visitor.submit('/tasks/new', { ...task, kind: 'weekly', dayOfWeek: '1' }),
    'The task was not saved',
  );
  const tasks = await visitor.html('/tasks');
  assert(textOf(tasks).includes('Every Monday at 08:15 (Europe/Zurich)'), 'The plan is missing');
  const address = new RegExp(`href="(/tasks/[0-9a-f-]+)"[^>]*>${task.title}`).exec(tasks)?.[1];
  assert(address, 'The list does not link the task');
  const edit = await visitor.html(address);
  assert(
    /<input[^>]*name="model"[^>]*value="local:test"/.test(edit),
    'Editing a task loses its only model',
  );
  const cleared = await refusedPage(visitor, base, address, {
    ...task,
    kind: 'daily',
    timeOfDay: '',
  });
  assert(
    cleared.includes('Enter a time.') &&
      !/<input[^>]*name="timeOfDay"[^>]*value="09:00"/.test(cleared),
    'An empty time was replaced by the default',
  );
  const chat = await visitor.submit(address, { run: 'yes' });
  assert(chat !== null && chat.startsWith('/chat/'), `The task did not run (${chat})`);
  await answered(visitor, chat.replace(/#.*/, ''), 'Launch checklist');
  assert(await visitor.submit(address, { remove: 'yes' }), 'The task stayed');
}

/** Nobody opens the chats, notes and tasks of another person. */
async function probeAccess(visitor: Visitor, stranger: Visitor): Promise<void> {
  const lists = ['/chats', '/notes', '/tasks'];
  for (const list of lists) {
    const source = await visitor.html(list);
    const address = /href="(\/(?:chat|notes|tasks)\/[0-9a-f-]{36})(?:#latest)?"/.exec(source)?.[1];
    assert(address, `${list} has no sample data`);
    assert(await statusOf(visitor, address) === 200, `${address} does not open`);
    assert(await statusOf(stranger, address) === 404, `A stranger opened ${address}`);
  }
  const foreign = await visitor.send('/notes/new', {
    method: 'POST',
    headers: { origin: 'https://other.example' },
    body: new URLSearchParams({ title: 'Foreign', body: 'Text' }),
  });
  await foreign.body?.cancel();
  assert(foreign.status === 403, 'Another site can send the forms of the app');
}

export async function probeAssistant(appHost: string, appName: string): Promise<void> {
  const [base] = await resolveResourceUrlsFromAppHost(appHost, appName);
  assert(base, 'Aspire did not publish the app endpoint');
  await eventually(
    () => createVisitor(base).html('/sign-in'),
    (source) => source.includes('Send code'),
    'The sign-in page did not render',
  );
  await probeSignInRequests(base);
  const expired = await createVisitor(base).send(`/chat/${crypto.randomUUID()}/changes`, {
    method: 'POST',
    headers: { origin: new URL(base).origin, 'Fresh-Partial': 'true' },
    body: new URLSearchParams({ message: 'Hello' }),
  });
  await expired.body?.cancel();
  assert(
    expired.status === 204 &&
      expired.headers.get('Fresh-Redirect') === new URL('/sign-in', base).href,
    'The partial form of a signed-out visitor did not lead to sign-in',
  );
  for (const path of ['/chat', '/chats', '/approvals', '/notes', '/tasks', '/usage']) {
    const guarded = await redirectOf(createVisitor(base), path);
    assert(
      guarded === `/sign-in?${new URLSearchParams({ next: path })}`,
      `A visitor without a session reached ${path} (${guarded})`,
    );
  }
  const visitor = await signIn(base, 'owner@example.com', '/chats');
  const stranger = await signIn(base, 'sam@example.com', '/chats');
  await probeAccess(visitor, stranger);
  assert(
    (await read(visitor, '/chat')).includes('In demo mode, a test model answers here.'),
    'The assistant walkthrough requires the local test model. No prompt was sent.',
  );
  const parts = await probeLiveAnswer(visitor, stranger, base);
  await probeStop(visitor, base);
  await probeApproval(visitor, base);
  await probeNotes(visitor, base);
  await probeTask(visitor, base);
  const usage = await visitor.html('/usage?days=7');
  for (const kind of ['axes', 'goal', 'ranking']) {
    assert(usage.includes(`data-chart="${kind}"`), `The usage report did not render ${kind}`);
  }
  assert(
    textOf(usage).includes('of 200,000 tokens used'),
    'The report does not show the daily limit',
  );
  if (Deno.env.get('ASSISTANT_BROWSER') === '1') {
    const script = new URL('../../../../../../tests/assistant/browser.mjs', import.meta.url);
    const { success } = await new Deno.Command('node', {
      args: [fromFileUrl(script), base],
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn().status;
    assert(success, 'The assistant browser test failed');
  }
  console.log(JSON.stringify({
    gate: 'assistant.walkthrough',
    ok: true,
    liveParts: parts,
    access: 'own-data-only',
    answers: ['live', 'stop', 'try-again'],
    proposals: ['approve', 'refuse', 'decided-once'],
    notes: ['markdown', 'conflict', 'delete'],
    tasks: ['plan', 'run-now', 'delete'],
  }));
}

if (import.meta.main) {
  const [appHost, appName] = Deno.args;
  if (!appHost || !appName) throw new Error('Expected apphost path and application name');
  await probeAssistant(appHost, appName);
}
