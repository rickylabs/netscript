// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { defineCommand, jsonCodec } from '@netscript/service/commands';
import { defineDbSpace } from '@netscript/database-drizzle';
import { defineAppDatabase, fromAspire, postgres } from '@netscript/database-drizzle-postgres';
import { pgSchema, text, uuid } from 'drizzle-orm/pg-core';
import { z } from 'zod';

const Invitation = z.object({ id: z.uuid(), email: z.email() });
type Invitation = z.infer<typeof Invitation>;
type Invite = { email: string };
const invitations = pgSchema('app').table('invitations', {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull(),
});
const database = defineAppDatabase({
  target: postgres({ connection: fromAspire('main') }),
  space: defineDbSpace('app', { schema: { invitations } }),
});
type Database = Awaited<ReturnType<typeof database.connect>>;
type Tx = Parameters<Parameters<Database['spaces']['app']['execute']>[0]>[0];

// #region sample
export default defineCommand<
  'members.invite', Invite, Invitation, Tx
>({
  name: 'members.invite',
  definitionVersion: 1,
  idempotency: {
    scope: ({ actor }) => actor.subject,
    fingerprint: (input) => input,
    response: jsonCodec(Invitation), //@receipt
  },
  records: { audit: 'required', outbox: 'required' },
  async handle({ tx, envelope, audit, publish }) {
    const [row] = await tx.insert(invitations)
      .values(envelope.input).returning(); //@row
    audit({
      action: 'invited', //@audit
      subject: { type: 'invitation', id: row.id },
    });
    publish({
      destination: 'jobs',
      topic: 'send-invitation', //@outbox
      payload: row,
      codec: jsonCodec(Invitation),
    });
    return row;
  },
});
// #endregion
