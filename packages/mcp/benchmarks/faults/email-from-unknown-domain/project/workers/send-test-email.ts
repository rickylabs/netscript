import { email } from './email.ts';

const result = await email.send({
  idempotencyKey: 'invitation-1',
  from: { email: 'team@mail.acme.example' },
  to: [{ email: 'ada@example.com' }],
  subject: 'Join your team on Acme',
  text: 'Accept the invitation.',
});
console.log(result);
