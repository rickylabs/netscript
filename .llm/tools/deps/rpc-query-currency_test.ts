import { assertEquals } from '@std/assert';

const root = new URL('../../../', import.meta.url);

Deno.test('RPC and query dependencies use the cut-over releases', async () => {
  const config = JSON.parse(await Deno.readTextFile(new URL('deno.json', root)));
  for (
    const name of [
      'client',
      'contract',
      'json-schema',
      'mcp',
      'openapi',
      'opentelemetry',
      'server',
      'shared',
      'tanstack-query',
      'zod',
    ]
  ) {
    assertEquals(config.catalog[`@orpc/${name}`], '2.0.0-beta.55', `@orpc/${name}`);
  }
  for (const name of ['query-core', 'preact-query']) {
    assertEquals(config.catalog[`@tanstack/${name}`], '^5.108.4', name);
  }
  assertEquals(config.catalog.zod, '^4.6.7');
  const hono = 'jsr:@hono/hono@5.0.3';
  assertEquals(config.scopes['./tools/docs-site/tour/'].hono, hono);
  for (
    const path of [
      'packages/service/deno.json',
      'packages/logger/deno.json',
      'packages/plugin-sagas-core/deno.json',
      'plugins/sagas/deno.json',
      'plugins/streams/deno.json',
      'plugins/triggers/deno.json',
      'plugins/workers/deno.json',
    ]
  ) {
    const member = JSON.parse(await Deno.readTextFile(new URL(path, root)));
    assertEquals(member.imports.hono, hono, path);
    for (const [name, target] of Object.entries(member.imports)) {
      if (name.startsWith('hono/')) assertEquals(target, hono + name.slice(4), path);
    }
  }
  const telemetry = JSON.parse(
    await Deno.readTextFile(new URL('packages/telemetry/deno.json', root)),
  );
  assertEquals(telemetry.imports.hono, hono);
  assertEquals(telemetry.imports['hono/route'], hono + '/route');
  assertEquals(telemetry.imports['@hono/otel'], undefined);
  assertEquals(
    telemetry.imports['@opentelemetry/semantic-conventions'],
    'npm:@opentelemetry/semantic-conventions@1.45.0',
  );
});
