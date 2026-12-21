import { assertRejects, assertStringIncludes } from '@std/assert';
import { MemoryFileSystemAdapter } from '../../../../kernel/adapters/scaffold/memory-fs.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import { addServiceHandler } from './add-service-handler.ts';

Deno.test('service add-handler verifies the contract then appends a router stub', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/app/contracts/versions/v1/orders.contract.ts',
    `
export const OrdersContractV1 = {
  createOrder: oc.meta(routeMeta({ method: 'POST', path: '/orders' })).input(z.object({})).output(z.unknown()),
};
`,
  );
  await fs.writeFile(
    '/app/services/orders/src/routers/v1.ts',
    `
import { v1 } from '@app/contracts';
export const OrdersV1 = {};
`,
  );
  const path = await addServiceHandler({
    service: 'orders',
    procedure: 'createOrder',
    version: 'v1',
    projectRoot: '/app',
  }, fs);
  assertStringIncludes(await fs.readFile(path), 'v1.orders.createOrder.handler');
});

Deno.test('#2922: service add-handler resolves nested custom-builder routes and hints on bare leaf names', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/app/contracts/versions/v1/billing.contract.ts',
    `
import { adminMutatingContract } from '../builders.ts';
export const BillingContractV1 = {
  customers: {
    setDefaultBillingContact: adminMutatingContract
      .route({ method: 'PUT', path: '/customers/{id}/default-billing-contact' })
      .input(z.object({ id: z.string() }))
      .output(z.object({ ok: z.boolean() })),
  },
};
`,
  );
  await fs.writeFile(
    '/app/services/billing/src/routers/v1.ts',
    `
import { v1 } from '@app/contracts';
export const BillingV1 = {
  customers: {},
};
`,
  );

  // Bare leaf name tells caller the exact qualified path instead of generic "not found"
  await assertRejects(
    () =>
      addServiceHandler({
        service: 'billing',
        procedure: 'setDefaultBillingContact',
        version: 'v1',
        projectRoot: '/app',
      }, fs),
    ScaffoldValidationError,
    'Found nested procedure(s): customers.setDefaultBillingContact',
  );

  // Qualified name succeeds and binds in the nested group
  const path = await addServiceHandler({
    service: 'billing',
    procedure: 'customers.setDefaultBillingContact',
    version: 'v1',
    projectRoot: '/app',
  }, fs);
  const content = await fs.readFile(path);
  assertStringIncludes(content, 'v1.billing.customers.setDefaultBillingContact.handler');
});
