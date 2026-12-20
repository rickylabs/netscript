import { workersContract } from '@netscript/plugin-workers-core/contracts/v1';
import { createServiceClient } from '@netscript/sdk/client';

export const jobs = createServiceClient({
  contract: workersContract,
  serviceName: 'workers-api',
  routerName: 'workers',
});
