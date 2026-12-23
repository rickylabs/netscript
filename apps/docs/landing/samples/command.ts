// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { defineCommand, jsonCodec } from '@netscript/service/commands';
import { z } from 'zod';

const Invitation = z.object({ id: z.uuid(), email: z.email() });
type Invitation = z.infer<typeof Invitation>;
type Invite = { email: string };
type Tx = { invitation: { create(args: { data: Invite }): Promise<Invitation> } };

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
    const row = await tx.invitation
      .create({ data: envelope.input }); //@row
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
