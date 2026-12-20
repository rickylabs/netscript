import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { closeKv, getRawKv } from '@netscript/kv';
import { createPluginService } from '@netscript/plugin/service';
import { z } from 'zod';
import { registerStaticJobDefinitions } from '../../src/runtime/generated-jobs.ts';
import { createWorkersServiceRuntime } from './service-runtime.ts';
import { router } from './router.ts';

Deno.test('triggerJob restores payload validation and refreshes generated jobs after API restart', async () => {
  const id = 'send-invite';
  const definition = {
    id,
    name: 'Send invite',
    entrypoint: './invite.ts',
    payloadSchema: z.object({ memberId: z.string() }),
    schedule: '0 9 * * *',
  };
  const boot = () => {
    const workers = createWorkersServiceRuntime();
    const app = createPluginService(router, {
      name: 'workers',
      auth: { public: true, reason: 'Test fixture' },
      context: () => ({ workers }),
      openApi: { title: 'Workers API' },
    }).build();
    return {
      registry: workers.jobRegistry,
      trigger: () =>
        app.request('/api/v1/workers/jobs/send-invite/trigger', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ payload: { memberId: 42 } }),
        }),
    };
  };
  await getRawKv({ provider: 'deno-kv', path: ':memory:', skipServiceDiscovery: true });
  try {
    const first = boot();
    await registerStaticJobDefinitions(first.registry, new Map([[id, definition]]));
    assertEquals((await first.trigger()).status, 422);
    await assertRejects(() => first.registry.registerJob(definition), Error, 'already exists');
    const restarted = boot();
    assertEquals((await restarted.registry.get(id))?.payloadSchema, undefined);
    await restarted.registry.update(id, { name: 'Pending restart' });
    const missing = await restarted.trigger();
    assertEquals(missing.status, 503);
    assertStringIncludes(await missing.text(), 'missing_payload_schema');
    await first.registry.disable(id);
    const changed = { ...definition, name: 'Invite member', schedule: undefined, timeout: 8000 };
    await registerStaticJobDefinitions(restarted.registry, new Map([[id, changed]]));
    assertEquals((await restarted.trigger()).status, 422);
    const stored = await first.registry.get(id);
    assertEquals(stored?.enabled, false);
    assertEquals(stored?.name, 'Invite member');
    assertEquals(stored?.timeout, 8000);
    assertEquals(stored?.schedule, undefined);
    await restarted.registry.update(id, { payloadSchema: undefined });
    assertEquals((await restarted.registry.get(id))?.payloadSchemaRequired, undefined);
    await registerStaticJobDefinitions(restarted.registry, new Map([[id, changed]]));
    assertEquals((await restarted.trigger()).status, 422);
    await registerStaticJobDefinitions(
      restarted.registry,
      new Map([[id, { ...changed, payloadSchema: undefined }]]),
    );
    assertEquals((await first.registry.get(id))?.payloadSchema, undefined);
    assertEquals((await restarted.registry.get(id))?.payloadSchemaRequired, undefined);
    assertEquals((await restarted.registry.get(id))?.payloadSchema, undefined);
  } finally {
    await closeKv();
  }
});
