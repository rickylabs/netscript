import { type AnyProcedure, os } from '@orpc/server';
import { wrapRouterWithProcedurePipeline } from '../../src/middleware/procedure-pipeline.ts';

const router = wrapRouterWithProcedurePipeline(
  { read: os.handler(() => 'ok') },
  { serviceId: Symbol('members'), serviceName: 'members' },
);
const read: AnyProcedure = router.read;

console.log(JSON.stringify(read['~orpc'].orderedMiddlewares.map((item) => item.middleware.name)));
