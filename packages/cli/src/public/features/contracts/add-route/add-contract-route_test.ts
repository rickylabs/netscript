import { assertEquals, assertStringIncludes } from '@std/assert';
import { MemoryFileSystemAdapter } from '../../../../kernel/adapters/scaffold/memory-fs.ts';
import { inspectContract } from '../inspect/inspect-contract.ts';
import { addContractRoute } from './add-contract-route.ts';

Deno.test('contract add-route emits an inspectable typed procedure', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/app/contracts/versions/v1/orders.contract.ts',
    `
import { z } from 'zod';
import { oc } from '@orpc/contract';
export const OrdersContractV1 = {};
export const OrdersV1 = implement(OrdersContractV1);
`,
  );
  const path = await addContractRoute({
    contract: 'orders',
    procedure: 'createOrder',
    method: 'post',
    path: '/orders',
    input: 'z.object({ name: z.string() })',
    output: 'z.object({ id: z.number() })',
    version: 'v1',
    projectRoot: '/app',
  }, fs);
  const source = await fs.readFile(path);
  assertStringIncludes(source, "import { routeMeta } from '@netscript/contracts';");
  assertStringIncludes(source, ".meta(routeMeta({ method: 'POST', path: '/orders' }))");
  const inspection = await inspectContract('orders', 'v1', '/app', fs);
  assertEquals(inspection.procedures[0].name, 'createOrder');
  assertEquals(inspection.procedures[0].output, 'z.object({ id: z.number() })');
});

Deno.test('#2922: contract add-route supports dot-qualified nested paths and explicit --builder', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/app/contracts/versions/v1/billing.contract.ts',
    `
import { z } from 'zod';
import { authedContract } from '../../base.ts';
export const BillingContractV1 = {
  customers: {
    getCustomer: authedContract
      .route({ method: 'GET', path: '/customers/{id}' })
      .output(z.object({ id: z.string() })),
  },
};
`,
  );
  const path = await addContractRoute({
    contract: 'billing',
    procedure: 'customers.setDefaultBillingContact',
    method: 'post',
    path: '/customers/{id}/default-billing-contact',
    builder: 'authedContract',
    input: 'z.object({ contactId: z.string() })',
    output: 'z.object({ ok: z.boolean() })',
    version: 'v1',
    projectRoot: '/app',
  }, fs);
  const updated = await fs.readFile(path);
  assertStringIncludes(updated, 'setDefaultBillingContact: authedContract');
  const inspection = await inspectContract('billing', 'v1', '/app', fs);
  assertEquals(
    inspection.procedures.map((p) => p.name),
    ['customers.getCustomer', 'customers.setDefaultBillingContact'],
  );
});
