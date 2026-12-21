import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { z } from 'zod';

export const pricingV2 = {
  quote: baseContract
    .meta(routeMeta({ method: 'GET', path: '/quote' }))
    .meta(accessMeta({ authentication: 'none' }))
    .input(z.object({ seats: z.number().int().positive() }))
    .output(z.object({ totalCents: z.number().int(), currency: z.literal('USD') })),
};
