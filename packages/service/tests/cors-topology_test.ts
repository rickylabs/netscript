import { assertEquals, assertThrows } from '@std/assert';
import { createService } from '../mod.ts';

Deno.test('CORS topology denies implicit cross-origin access and rejects credentialed wildcard', async () => {
  const previous = Deno.env.get('NETSCRIPT_CORS_ORIGINS');
  Deno.env.delete('NETSCRIPT_CORS_ORIGINS');
  try {
    const app = createService({}, { name: 'cors-default-conformance' }).withCors().withHealth()
      .build();
    const response = await app.request('/health', {
      headers: { origin: 'https://foreign.example' },
    });
    assertEquals(response.status, 200);
    assertEquals(response.headers.get('access-control-allow-origin'), null);
    assertEquals(response.headers.get('access-control-allow-credentials'), null);
    await response.body?.cancel();
    assertThrows(
      () =>
        createService({}, { name: 'cors-invalid-conformance' })
          .withCors({ origin: '*', credentials: true }).build(),
      Error,
    );
  } finally {
    if (previous !== undefined) Deno.env.set('NETSCRIPT_CORS_ORIGINS', previous);
  }
});

Deno.test('CORS allowlist refuses foreign simple and preflight origins without enabling credentialed reads', async () => {
  const appOrigin = 'https://app.example';
  const app = createService({}, { name: 'cors-allowlist-conformance' })
    .withCors({ origin: [appOrigin] }).withHealth().build();
  for (const method of ['GET', 'OPTIONS']) {
    for (const origin of [appOrigin, 'https://foreign.example']) {
      const response = await app.request('/health', {
        method,
        headers: {
          origin,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization',
        },
      });
      assertEquals(
        response.headers.get('access-control-allow-origin'),
        origin === appOrigin ? origin : null,
      );
      assertEquals(response.headers.get('access-control-allow-credentials'), null);
      await response.body?.cancel();
    }
  }
});
