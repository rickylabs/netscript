import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  appendContractRoute,
  inspectContractSource,
  promoteContractSource,
} from './contract-source.ts';

const SOURCE = `
import { z } from 'zod';
import { oc } from '@orpc/contract';
export const OrdersContractV1 = {
  list: oc
    .route({ method: 'GET', path: '/orders' })
    .input(z.object({ limit: z.number() }))
    .output(z.array(z.string())),
};
export const OrdersV1 = implement(OrdersContractV1);
`;

Deno.test('contract source promotion renames versioned symbols and prose', () => {
  const promoted = promoteContractSource(`${SOURCE}\n// Version 1`, 'v1', 'v2');
  assertStringIncludes(promoted, 'OrdersContractV2');
  assertStringIncludes(promoted, 'OrdersV2');
  assertStringIncludes(promoted, 'Version 2');
});

Deno.test('contract route append round-trips through structured inspection', () => {
  const updated = appendContractRoute(
    SOURCE,
    'orders',
    'v1',
    'createOrder',
    'POST',
    '/orders',
    'z.object({ name: z.string() })',
    'z.object({ id: z.number() })',
  );
  assertStringIncludes(updated, "import { routeMeta } from '@netscript/contracts';");
  assertStringIncludes(updated, '.meta(routeMeta({ method:');
  const procedures = inspectContractSource(updated);
  assertEquals(procedures, [
    {
      name: 'list',
      method: 'GET',
      path: '/orders',
      input: 'z.object({ limit: z.number() })',
      output: 'z.array(z.string())',
    },
    {
      name: 'createOrder',
      method: 'POST',
      path: '/orders',
      input: 'z.object({ name: z.string() })',
      output: 'z.object({ id: z.number() })',
    },
  ]);
});

Deno.test('#2922: nested groups, custom wrapper builders, neighbouring builder inheritance, and duplicate isolation', () => {
  const nestedSource = `
import { z } from 'zod';
import { adminMutatingContract, authedContract } from '../builders.ts';

export const BillingContractV1 = {
  customers: {
    list: authedContract
      .route({ method: 'GET', path: '/customers' })
      .input(z.object({}))
      .output(z.array(z.string())),
    update: adminMutatingContract
      .route({ method: 'PATCH', path: '/customers/{id}' })
      .input(z.object({ id: z.string() }))
      .output(z.object({ ok: z.boolean() })),
  },
  invoices: {
    list: authedContract
      .route({ method: 'GET', path: '/invoices' })
      .input(z.object({}))
      .output(z.array(z.string())),
  },
};
`;

  // Explicit --builder inside an existing nested group
  const withContact = appendContractRoute(
    nestedSource,
    'billing',
    'v1',
    'customers.setDefaultBillingContact',
    'PUT',
    '/customers/{id}/default-billing-contact',
    'z.object({ id: z.string(), contactId: z.string() })',
    'z.object({ ok: z.boolean() })',
    'adminMutatingContract',
  );
  assertStringIncludes(withContact, 'setDefaultBillingContact: adminMutatingContract');

  // Creates missing nested group cleanly & inherits contract builder
  const withPayments = appendContractRoute(
    withContact,
    'billing',
    'v1',
    'payments.list',
    'GET',
    '/payments',
  );
  assertStringIncludes(withPayments, 'payments: {');

  const inspected = inspectContractSource(withPayments);
  assertEquals(
    inspected.map((p) => `${p.name}:${p.method}:${p.path}`),
    [
      'customers.list:GET:/customers',
      'customers.update:PATCH:/customers/{id}',
      'customers.setDefaultBillingContact:PUT:/customers/{id}/default-billing-contact',
      'invoices.list:GET:/invoices',
      'payments.list:GET:/payments',
    ],
  );

  // Unknown --builder fails with clear explanation
  assertThrows(
    () =>
      appendContractRoute(
        nestedSource,
        'billing',
        'v1',
        'customers.archive',
        'POST',
        '/customers/{id}/archive',
        undefined,
        undefined,
        'missingBuilder',
      ),
    Error,
    'Builder "missingBuilder" was not found',
  );

  // Non-inline group fails with clear explanation
  const externalGroupSource = `
import { customersGroup } from './customers.ts';
export const BillingContractV1 = {
  customers: customersGroup,
};
`;
  assertThrows(
    () =>
      appendContractRoute(
        externalGroupSource,
        'billing',
        'v1',
        'customers.setDefaultBillingContact',
        'PUT',
        '/customers/{id}/default-billing-contact',
      ),
    Error,
    'not an inline object literal',
  );
});
