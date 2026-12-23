import {
  assertEquals,
  assertExists,
  assertObjectMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { join } from '@std/path';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { HmacSha256WebhookVerifier } from '@netscript/plugin-triggers-core/adapters';
import type { TriggerEventId } from '@netscript/plugin-triggers-core/domain';
import { exportMembers } from '../../../docs/content/_example/workers/tasks/export-members.ts';
import { mailBounced } from '../../../docs/content/_example/triggers/mail-bounced.ts';
import { dailyExpiry } from '../../../docs/content/_example/triggers/expire-invitations.ts';
import { createExampleWorkspace, REPO_ROOT } from './example-workspace.ts';
import { readPlan } from './group-plan.ts';

Deno.test('the Group 1 plan names files in the example project', async () => {
  const content = join(REPO_ROOT, 'docs/content');
  const plan = await readPlan(join(content, '_groups/g01.json'), 1);
  assertEquals(new Set(plan.exampleFiles).size, 8);
  for (const file of plan.exampleFiles) {
    assertEquals((await Deno.stat(join(content, '_example', file))).isFile, true, file);
  }
});

const scheduledAt = '2026-01-08T02:00:00.000Z';
const event = {
  id: 'delivery-1' as TriggerEventId,
  idempotencyKey: 'delivery-1',
  status: 'in-flight',
  attempt: 1,
  detectedAt: scheduledAt,
  updatedAt: scheduledAt,
} as const;
const now = () => new Date(scheduledAt);

function hasPython(): boolean {
  try {
    const result = new Deno.Command('python3', { args: ['--version'] }).outputSync();
    assertEquals(result.code, 0);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

Deno.test('export-members sets the Python runtime, deadline and retry limit', () => {
  assertObjectMatch(exportMembers, {
    id: 'export-members',
    type: 'python',
    entrypoint: './tasks/export_members.py',
    timeout: 30_000,
    maxRetries: 3,
  });
});

Deno.test('Python reads TASK_PAYLOAD and prints the exported rows last', async () => {
  if (!hasPython()) {
    console.warn('Skipping member export because python3 is missing.');
    return;
  }
  const rows = [
    { name: 'Ada', email: 'ada@acme.example' },
    { name: 'Zoë', email: 'zoe@acme.example' },
  ];
  const members = rows.map((row, id) => ({ id: String(id), ...row }));
  const result = await new Deno.Command('python3', {
    cwd: join(REPO_ROOT, 'docs/content/_example'),
    args: ['-u', exportMembers.entrypoint!],
    env: { TASK_PAYLOAD: JSON.stringify({ members }) },
  }).output();
  const decode = new TextDecoder();
  assertEquals(result.code, 0, decode.decode(result.stderr));
  assertEquals(JSON.parse(decode.decode(result.stdout).trim().split('\n').at(-1)!), {
    count: 2,
    rows,
  });
});

Deno.test('mail-bounced verifies the raw body and passes the delivery key to one job', async () => {
  assertObjectMatch(mailBounced, {
    id: 'mail-bounced',
    path: '/api/v1/webhooks/mail-bounced',
    verifier: 'hmac-sha256',
    secretEnv: 'MAIL_WEBHOOK_SECRET',
  });
  const payload = {
    invitationId: 'be05ba16-84dc-4e73-98a4-c79f4a0bc950',
    email: 'ada@acme.example',
    reason: 'Mailbox not found',
  };
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const body = encode(payload);
  const secret = 'test-mail-secret';
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  const headers = new Headers({
    'x-hub-signature-256': 'sha256=' + signature,
    'x-idempotency-key': event.idempotencyKey,
  });
  const verifier = new HmacSha256WebhookVerifier({ signatureHeader: 'x-hub-signature-256' });
  const verified = await verifier.verify({ headers, secret, body });
  assertEquals(verified, { ok: true, idempotencyKey: event.idempotencyKey });
  assertEquals((await verifier.verify({ headers, body })).ok, false);
  const unsigned = new Headers(headers);
  unsigned.delete('x-hub-signature-256');
  assertEquals(await verifier.verify({ headers: unsigned, secret, body }), {
    ok: false,
    reason: 'missing-signature',
  });
  const invalid = { ok: false, reason: 'invalid-signature' };
  for (const value of ['not-hex', signature.slice(0, -2)]) {
    const malformed = new Headers(headers);
    malformed.set('x-hub-signature-256', 'sha256=' + value);
    assertEquals(await verifier.verify({ headers: malformed, secret, body }), invalid);
  }
  assertEquals(await verifier.verify({ headers, secret: 'wrong-secret', body }), invalid);
  const tampered = encode({ ...payload, reason: 'Other reason' });
  assertEquals((await verifier.verify({ headers, secret, body: tampered })).ok, false);

  const triggerId = mailBounced.id;
  const deliver = (body: unknown) =>
    mailBounced.handler({
      ...event,
      idempotencyKey: verified.idempotencyKey,
      triggerId,
      kind: 'webhook',
      payload: {
        body,
        headers: Object.fromEntries(headers),
        method: 'POST',
        path: mailBounced.path,
      },
    }, { triggerId, now });
  const actions = await deliver(payload);
  assertEquals(actions.length, 1);
  assertObjectMatch(actions[0]!, {
    kind: 'enqueue-job',
    jobId: 'record-mail-bounce',
    options: { payload, idempotencyKey: event.idempotencyKey },
  });
  await assertRejects(() => deliver({ ...payload, email: 'invalid' }), z.ZodError);
});

Deno.test('the daily expiry job uses the scheduled time even when the trigger fires late', async () => {
  assertObjectMatch(dailyExpiry, { id: 'expire-invitations', cron: '0 2 * * *', timezone: 'UTC' });
  const { id: triggerId, cron, timezone } = dailyExpiry;
  const actions = await dailyExpiry.handler({
    ...event,
    triggerId,
    kind: 'scheduled',
    payload: { scheduledAt, firedAt: '2026-01-08T02:05:00.000Z', cron, timezone },
  }, { triggerId, now });
  assertEquals(actions.length, 1);
  assertObjectMatch(actions[0]!, {
    kind: 'enqueue-job',
    jobId: 'expire-invitations',
    options: { payload: { scheduledAt }, idempotencyKey: event.idempotencyKey },
  });
});

Deno.test('the scaffold discovers the export, registers both triggers and runs their jobs', async () => {
  const workspace = await createExampleWorkspace();
  try {
    const run = async (script: string) => {
      const result = await workspace.shell(script, { isolated: true, timeoutMs: 300_000 });
      assertEquals(result.code, 0, result.text);
      return result.text;
    };
    await run(`set -e
netscript db generate --offline --name invitations
deno check --unstable-kv workers/tasks/export-members.ts workers/jobs/record-mail-bounce.ts \\
  workers/jobs/expire-invitations.ts triggers/mail-bounced.ts triggers/expire-invitations.ts \\
  .netscript/generated/plugin-workers/job-registry.ts .netscript/generated/plugin-triggers/triggers.registry.ts`);

    // The workers CLI discovers tasks under workers/tasks. Only jobs and triggers get static maps.
    const cli = 'deno run -A @netscript/plugin-workers/cli';
    if (hasPython()) {
      const row = { name: 'Ada', email: 'ada@acme.example' };
      const members = [{ id: '1', ...row }];
      const env = JSON.stringify({ TASK_PAYLOAD: JSON.stringify({ members }) });
      // Move the script so a fallback to the default tasks directory would fail.
      const output = await run(`set -e
mv tasks/export_members.py .
NETSCRIPT_TASKS_DIR="$PWD" ${cli} run-task export-members --env='${env}'`);
      // The CLI streams the script output before printing the full task report.
      const expected = { count: 1, rows: [row] };
      assertEquals(JSON.parse(output.split('\n', 1)[0]!), expected);
      const report = output.match(/^\{\n[\s\S]*?^\}$/m);
      assertExists(report, output);
      const { result } = JSON.parse(report[0]);
      assertEquals(result.taskId, 'export-members');
      assertEquals(result.result, expected);
    } else {
      assertStringIncludes(
        await run(`${cli} show-task export-members`),
        'workers/tasks/export-members.ts',
      );
    }

    await run(`set -e
export ConnectionStrings__main="$PWD/invitations.db"
netscript db migrate --url "$ConnectionStrings__main"
deno eval --unstable-kv '
import assert from "node:assert/strict";
import { InProcessJobRunner } from "@netscript/plugin-workers-core/runtime";
import { appSchema, db } from "./database/mod.ts";
import { registry as jobs } from "./.netscript/generated/plugin-workers/job-registry.ts";
import { registry as triggers } from "./.netscript/generated/plugin-triggers/triggers.registry.ts";

const { eq, invitations, members } = appSchema;
assert.equal(triggers.get("mail-bounced")?.kind, "webhook");
assert.equal(triggers.get("expire-invitations")?.kind, "scheduled");
const [member] = await db.spaces.app.execute((tx) =>
  tx.insert(members).values({ name: "Li", email: "li@acme.example" }).returning()
);
assert.ok(member.updatedAt instanceof Date);
const [old] = await db.spaces.app.execute((tx) =>
  tx.insert(invitations).values({
    email: "ada@acme.example",
    createdAt: new Date("2026-01-01T02:00:00Z"),
  }).returning()
);
const [fresh] = await db.spaces.app.execute((tx) =>
  tx.insert(invitations).values({
    email: "zoe@acme.example",
    createdAt: new Date("2026-01-01T02:00:01Z"),
  }).returning()
);
const runner = new InProcessJobRunner({ registry: jobs });
const dispatch = async (id, payload) => {
  assert.ok(jobs.has(id), id);
  const result = await runner.dispatch({ id }, { id: crypto.randomUUID(), payload });
  assert.equal(result.success, true, result.error);
  return result.data;
};
const bounce = { invitationId: old.id, email: old.email, reason: "Unknown mailbox" };
const unknown = { ...bounce, invitationId: crypto.randomUUID() };
assert.deepEqual(await dispatch("record-mail-bounce", unknown), { recorded: 0 });
assert.deepEqual(await dispatch("record-mail-bounce", { ...bounce, email: fresh.email }), { recorded: 0 });
assert.deepEqual(await dispatch("record-mail-bounce", bounce), { recorded: 1 });
assert.deepEqual(await dispatch("record-mail-bounce", bounce), { recorded: 0 });
const changed = { ...bounce, reason: "Mailbox full" };
assert.deepEqual(await dispatch("record-mail-bounce", changed), { recorded: 0 });
const expiry = { scheduledAt: "${scheduledAt}" };
assert.deepEqual(await dispatch("expire-invitations", expiry), { expired: 1 });
assert.deepEqual(await dispatch("expire-invitations", expiry), { expired: 0 });
const [saved] = await db.spaces.app.execute((tx) =>
  tx.select().from(invitations).where(eq(invitations.id, old.id))
);
assert.equal(saved.bounceReason, bounce.reason);
assert.equal(saved.expiredAt.toISOString(), expiry.scheduledAt);
const [freshSaved] = await db.spaces.app.execute((tx) =>
  tx.select().from(invitations).where(eq(invitations.id, fresh.id))
);
assert.deepEqual(freshSaved, fresh);
await db.close();
'`);
  } finally {
    await workspace.remove();
  }
});
