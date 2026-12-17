/** One HTTP process for the native Redis quota conformance test. */
import { os } from '@orpc/server';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createService } from '@netscript/service';
import { createStaticCredentialAuthenticator } from '@netscript/service/auth';
import { createKvRateLimitStore } from '@netscript/service/rate-limit';

if (import.meta.main) {
  const [url, clock, duration] = Deno.args;
  const identity = (subject: string, quota: number) => ({
    subject,
    claims: { tenantId: 'tenant:a', quota },
    scopes: [],
    roles: [],
  });
  const credentials = {
    ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [
      'client-' + i,
      identity('shared:' + i, i % 2 ? 1_000_000 : 100),
    ])),
    standard: identity('changing', 2),
    reduced: identity('changing', 1),
    increased: identity('changing', 3),
  };
  await using kv = await RedisKvAdapter.openFixedWindow({ url });
  // Contradictory application clocks on opposite sides of a minute boundary.
  Date.now = () => Number(clock);
  const running = await createService({ read: os.handler(() => 'ok') }, { name: 'quota' })
    .withAuthn({
      authenticator: createStaticCredentialAuthenticator({ scheme: 'bearer', credentials }),
    })
    .withProcedureRateLimit({
      store: createKvRateLimitStore(kv, { prefix: ['orders'], variable: true }),
      anonymous: 'deny',
      limit: ({ principal }) => Number(principal.claims.quota),
      windowMs: Number(duration),
    }).withRPC().serve({ hostname: '127.0.0.1', port: 0, handleSignals: false });
  try {
    await Deno.stdout.write(new TextEncoder().encode('READY=' + running.addr.port + '\n'));
    await Deno.stdin.read(new Uint8Array(1));
  } finally {
    await running.stop();
  }
}
