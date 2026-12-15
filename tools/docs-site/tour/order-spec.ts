// Use the same mounted handler as a service, with an in-memory request.
import { createOpenAPISpec } from '@netscript/service';
import { implement } from 'npm:@orpc/server@^1.17.3';
import { Hono } from 'jsr:@hono/hono@4.13.23';
import { orderConfirmation as confirm } from './examples.ts';

const api = implement({ confirm });
const router = api.router({
  confirm: api.confirm.handler(() => ({ id: 'SO-10480', status: 'confirmed', total: 342.5 })),
});
const app = new Hono();
app.get('/api/openapi.json', createOpenAPISpec(router, { title: 'Orders API', version: '1.0.0' }));
const response = await app.request('/api/openapi.json');
if (!response.ok) throw new Error('Could not generate the example spec');
const spec = await response.json();
if (!spec.paths?.['/orders/{id}/confirm']?.post?.['x-netscript-roles']?.includes('operator')) {
  throw new Error('Missing operator role');
}
const path = 'docs/presentation/tour/orders.openapi.json';
const body = JSON.stringify(spec, null, 2) + '\n';
if (Deno.args.includes('--check')) {
  if (body !== await Deno.readTextFile(path)) throw new Error('Outdated demo OpenAPI document');
} else await Deno.writeTextFile(path, body);
