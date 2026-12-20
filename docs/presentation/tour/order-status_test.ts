import { assertEquals, assertRejects } from '@std/assert';
import { ToolInputValidationError } from '@netscript/ai/tools';
import { toolsFor } from './order-status.ts';

const orders = [{ orderId: 'SO-10480', customerId: 'C-17', status: 'Confirmed' }];
const input = { orderId: orders[0].orderId };
const owner = toolsFor({ customerId: 'C-17' }, orders);
const visitor = toolsFor({ customerId: 'C-42' }, orders);

Deno.test('The customer receives only the status', async () => {
  const result = await owner.dispatch('order-status', input);
  assertEquals(result.output, { status: 'Confirmed' });
});
Deno.test('Other customers see the same result as for an unknown order', async () => {
  const other = await visitor.dispatch('order-status', input);
  const absent = await owner.dispatch('order-status', { orderId: 'SO-10481' });
  assertEquals(other.output, null);
  assertEquals(other.output, absent.output);
});
Deno.test('The model cannot override the customer in the session', async () => {
  await assertRejects(
    () => visitor.dispatch('order-status', { ...input, customerId: 'C-17' }),
    ToolInputValidationError,
  );
});
