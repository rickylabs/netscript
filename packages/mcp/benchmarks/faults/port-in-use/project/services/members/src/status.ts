import { os } from '@orpc/server';
import { defineService } from '@netscript/service';

await defineService({ status: os.handler(() => 'ok') }, {
  name: 'status',
  port: Number(Deno.env.get('PORT')),
  auth: { public: true, reason: 'The status is public' },
});
