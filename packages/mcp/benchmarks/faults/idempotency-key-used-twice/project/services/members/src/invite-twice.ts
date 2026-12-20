import { createCommandExecutor, defineCommand, jsonCodec } from '@netscript/service/commands';
import { createMemoryCommandStore } from '@netscript/service/commands/testing';
import { z } from 'zod';

const invite = defineCommand({
  name: 'members.invite',
  definitionVersion: 1,
  idempotency: {
    mode: 'required',
    scope: () => 'members',
    fingerprint: (input: { email: string }) => input,
    response: jsonCodec(z.string()),
  },
  records: { audit: 'optional', outbox: 'optional' },
  handle: ({ envelope }) => Promise.resolve(envelope.input.email),
});
const executor = createCommandExecutor({ store: createMemoryCommandStore() });
const send = (email: string) =>
  executor.execute(invite, {
    input: { email },
    actor: { kind: 'principal', subject: 'admin', scheme: 'test' },
    correlationId: 'request-1',
    idempotencyKey: 'invite-team-000001',
  });

console.log(await send('ada@example.com'));
try {
  await send('grace@example.com');
} catch (error) {
  console.log(error instanceof Error && 'failure' in error ? error.failure : error);
}
