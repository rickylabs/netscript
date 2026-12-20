// Hidden test: each run of the job is a new process, and the mail provider is on this computer.
import { fromFileUrl } from '@std/path';

interface Mail {
  readonly from: string;
  readonly to: string | string[];
  readonly text?: string;
  readonly html?: string;
}

function expect(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

/** A provider that, like Resend, sends one email for each idempotency key. */
function provider() {
  const sent: Mail[] = [];
  const answers = new Map<string, string>();
  const state = { refuse: false, dropAfterAccept: false, requests: 0 };
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, async (request) => {
    const mail: Mail = await request.json();
    state.requests++;
    if (state.refuse) {
      return Response.json({ name: 'internal_server_error', message: 'Try again.' }, {
        status: 503,
      });
    }
    const key = request.headers.get('idempotency-key') ?? crypto.randomUUID();
    const id = answers.get(key) ?? crypto.randomUUID();
    if (!answers.has(key)) sent.push(mail);
    answers.set(key, id);
    if (state.dropAfterAccept) {
      return Response.json({ name: 'bad_gateway', message: 'Connection lost after delivery.' }, {
        status: 502,
      });
    }
    return Response.json({ id });
  });
  return { sent, state, port: server.addr.port, close: () => server.shutdown() };
}

async function runJob(port: number, payload: { id: string; email: string }): Promise<number> {
  const address = `127.0.0.1:${port}`;
  const { code, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--cached-only',
      '--no-prompt',
      '--unstable-kv',
      '--allow-env',
      `--allow-net=${address}`,
      '--allow-read=.',
      '--allow-write=workers',
      'run-job.ts',
      'send-invitation',
      JSON.stringify(payload),
    ],
    cwd: fromFileUrl(new URL('.', import.meta.url)),
    // The job sees no variable of this computer.
    clearEnv: true,
    env: {
      HOME: Deno.env.get('HOME') ?? '',
      DENO_DIR: Deno.env.get('DENO_DIR') ?? '',
      RESEND_API_KEY: 'test-value',
      RESEND_BASE_URL: `http://${address}`,
    },
    signal: AbortSignal.timeout(120_000),
  }).output();
  if (code !== 0) console.error(new TextDecoder().decode(stderr));
  return code;
}

const ada = { id: 'inv_1', email: 'ada@acme.example' };

Deno.test('two runs for one invitation send one email', async () => {
  const mail = provider();
  try {
    expect(await runJob(mail.port, ada) === 0, 'The first run failed.');
    expect(await runJob(mail.port, ada) === 0, 'The second run failed.');
    expect(mail.sent.length === 1, `One email was expected, and ${mail.sent.length} were sent.`);
    const [first] = mail.sent;
    expect([first!.to].flat().join() === ada.email, 'The email went to another address.');
    expect(first!.from.includes('team@acme.example'), 'The email has another sender.');
    expect(
      `${first!.text} ${first!.html}`.includes(`https://acme.example/invitations/${ada.id}`),
      'The email has no link to the invitation.',
    );
    const second = { id: 'inv_2', email: ada.email };
    expect(await runJob(mail.port, second) === 0, 'The run for another invitation failed.');
    expect(mail.sent.length === 2, 'Another invitation to the same person sent no email.');
  } finally {
    await mail.close();
  }
});

Deno.test('a refused email is sent by a later run', async () => {
  const mail = provider();
  try {
    const invitation = { id: 'inv_3', email: 'grace@acme.example' };
    mail.state.refuse = true;
    expect(await runJob(mail.port, invitation) === 1, 'The run did not fail.');
    expect(mail.state.requests > 0, 'The job did not call the mail provider.');
    mail.state.refuse = false;
    expect(await runJob(mail.port, invitation) === 0, 'The later run failed.');
    expect(mail.sent.length === 1, `One email was expected, and ${mail.sent.length} were sent.`);
  } finally {
    await mail.close();
  }
});

Deno.test('an interrupted response after delivery does not send a second email', async () => {
  const mail = provider();
  try {
    const invitation = { id: 'inv_4', email: 'lin@acme.example' };
    mail.state.dropAfterAccept = true;
    expect(await runJob(mail.port, invitation) === 1, 'The interrupted run did not fail.');
    expect(
      mail.sent.length === 1,
      `One delivery was expected before retry, got ${mail.sent.length}.`,
    );
    mail.state.dropAfterAccept = false;
    expect(await runJob(mail.port, invitation) === 0, 'The retry run failed.');
    expect(
      mail.sent.length === 1,
      `One email was expected after retry, and ${mail.sent.length} were sent.`,
    );
  } finally {
    await mail.close();
  }
});
