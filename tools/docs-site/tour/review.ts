import { z } from 'zod';
import { accessMeta, baseContract } from '@netscript/contracts';
import { defineServices } from '@netscript/sdk/presets';

const ordersContract = {
  get: baseContract
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({ id: z.string(), region: z.string() }))
    .output(z.object({ id: z.string(), status: z.string(), total: z.number() })),
};

const { clients, queries, queryUtils } = defineServices({
  orders: { contract: ordersContract },
});

const input = { id: 'SO-10480', region: 'CH' };
await clients.orders.get(input);
await queries.orders.get(input);
queryUtils.orders.get.queryKey({ input });
