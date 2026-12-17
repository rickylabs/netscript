import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync } from 'node:fs';
import { env } from 'node:process';
import { createDefine } from '@netscript/fresh/server';
import type { ServiceClient, ServiceClientContext } from '@netscript/sdk/client';
import type { contract } from './orders.ts';

export const caller: AsyncLocalStorage<string> = new AsyncLocalStorage<string>();

export interface State {
  client: ServiceClient<typeof contract, ServiceClientContext & { authorization: string }>;
}

export const define: ReturnType<typeof createDefine<State>> = createDefine<State>();

export function record(event: string, data: object = {}): void {
  if (env.ORDERS_LOG) appendFileSync(env.ORDERS_LOG, JSON.stringify({ event, ...data }) + '\n');
}
