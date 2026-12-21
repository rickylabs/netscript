// These examples run locally on fixed data.
import './experiments.ts';
import './inspect-runs.ts';
import type { AnyContractProcedure } from '@orpc/contract';
import { jobRetryDelay } from '../../../packages/plugin-workers-core/src/domain/job-retry-policy.ts';
import { createSingleflight } from '@netscript/kv/singleflight';
import { toolsFor } from '../../../docs/presentation/tour/order-status.ts';
import { ToolInputValidationError } from '@netscript/ai/tools';
const orders = [{ orderId: 'SO-10480', customerId: 'C-17', status: 'Confirmed' }];
// Import the implementation directly so the offline tour avoids the service runtime.
import { createContractAuthorizer } from '../../../packages/service/src/auth/contract/contract-authorizer.ts';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { defineServices } from '@netscript/sdk/presets';
import { createRedactedSecretHandle } from '@netscript/plugin-frontend-core';
import { definePlugin } from '@netscript/plugin';
import { z } from 'zod';
import { defineSaga, sagaCompensate, sagaComplete, schedule } from '@netscript/plugin-sagas-core';
const Order = z.object({ id: z.string(), status: z.string(), total: z.number() });
const ordersContract = {
  get: baseContract
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({
      id: z.string(),
      region: z.string(),
    }))
    .output(Order),
};
const confirm = baseContract
  .meta(routeMeta({ method: 'POST', path: '/orders/{id}/confirm' }))
  .meta(accessMeta({
    authentication: 'required',
    authorization: { roles: ['operator'] },
  }))
  .input(z.object({ id: z.string() }))
  .output(Order);

export const orderConfirmation: AnyContractProcedure = confirm;
const contract = { ...ordersContract, confirm };
type OrderState = { status: 'placed' | 'awaiting-payment' | 'paid' | 'cancelled' };
type Placed = { id: string };
const orderSaga = defineSaga('order-fulfilment')
  .state<OrderState>({ status: 'placed' })
  .on<'OrderPlaced', Placed>('OrderPlaced', (saga, event) => {
    saga.state.status = 'awaiting-payment';
    return [schedule({
      type: 'PaymentOverdue',
      payload: event.payload,
    }, '15m')];
  })
  .on<'PaymentReceived', Placed>('PaymentReceived', (saga) => {
    saga.state.status = 'paid';
    return [sagaComplete()];
  })
  .on<'PaymentOverdue', Placed>(
    'PaymentOverdue',
    (saga, event) =>
      saga.state.status === 'paid' ? [] : [sagaCompensate({
        type: 'ReleaseStock',
        payload: event.payload,
      })],
  )
  .compensate<'ReleaseStock', Placed>('ReleaseStock', (saga) => {
    saga.state.status = 'cancelled';
    return [];
  })
  .build();
const webhooksPlugin = definePlugin('@acme/webhooks', '1.0.0')
  .withService({
    name: 'webhooks-api',
    entrypoint: 'services/api/main.ts',
  })
  .withFrontend({
    export: './frontend',
    framework: 'fresh',
  })
  .build();
const authorizer = createContractAuthorizer(contract);
authorizer.bind({ apiPath: '/api', rpcPath: '/api/rpc' });
async function access(role: string) {
  const decision = await authorizer.authorize({
    principal: { subject: 'user:1', scopes: [], roles: [role], scheme: 'custom', claims: {} },
    method: 'POST',
    path: '/api/orders/SO-10480/confirm',
  });
  return decision.allow;
}
Object.assign(globalThis, {
  orderExamples: {
    checkout: orderSaga,
    access,
    key(region: string) {
      const { queryUtils } = defineServices({ orders: { contract: ordersContract } });
      const input = { id: 'SO-10480', region };
      return queryUtils.orders.get.queryKey({ input });
    },
    hooks: webhooksPlugin,
    createRedactedSecretHandle,
    createSingleflight,
    receiptDelay(retry: number) {
      return jobRetryDelay({
        maxRetries: 5,
        backoff: 'exponential',
        delayMs: 1000,
        maxDelayMs: 60000,
      }, retry);
    },
    async lookup(customerId: string, orderId = orders[0].orderId) {
      const tools = toolsFor({ customerId }, orders);
      return (await tools.dispatch('order-status', { orderId })).output;
    },
    async checkExtraArgument(customerId: string, orderId: string) {
      const tools = toolsFor({ customerId }, orders);
      try {
        await tools.dispatch('order-status', { orderId, customerId: orders[0].customerId });
        return 'Accepted';
      } catch (error) {
        if (error instanceof ToolInputValidationError) return 'ToolInputValidationError';
        throw error;
      }
    },
  },
});
