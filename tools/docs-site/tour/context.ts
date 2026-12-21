// deno-lint-ignore-file no-unused-vars no-explicit-any
// The hover generator prepends this file to each example. The application supplies
// the service router, model provider and UI components outside these excerpts.
import type * as React from 'preact';
import { createCrudContract } from '@netscript/contracts/crud';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
import { type AuthBackendPort, createAuthBackendRegistry } from '@netscript/plugin-auth-core';
import { createLdapDirectoryPort, type DirectoryPort } from '@netscript/directory-ldap';
import { z } from 'zod';
import { accessMeta, baseContract } from '@netscript/contracts';
import {
  createContractAuthorizer,
  createService,
  defineService,
  type ServiceApp,
} from '@netscript/service';
import {
  createInProcessServiceRegistry,
  createInProcessTransport,
} from '@netscript/sdk/in-process';
import { defineServices } from '@netscript/sdk/presets';
import {
  createLocaleSdkClientContribution,
  defineSdkClientContribution,
} from '@netscript/sdk/client';
import { CacheQuery, cacheQuery, setCacheProvider } from '@netscript/sdk/cache';
import type { CacheStore } from '@netscript/sdk';
import { defineSaga, sagaCompensate, sagaComplete, schedule } from '@netscript/plugin-sagas-core';
import { createSuccessResult, defineJob } from '@netscript/plugin-workers-core';
import { defineTask } from '@netscript/plugin-workers-core/builders';
import { createDurableStream, defineStreamSchema } from '@netscript/plugin-streams-core';
import {
  defineScheduledTrigger,
  defineWebhook,
  enqueueJob,
} from '@netscript/plugin-triggers-core/builders';
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core';
import { createRedactedSecretHandle } from '@netscript/plugin-frontend-core';
import { definePlugin } from '@netscript/plugin';
import { createToolRegistry, defineAiTool } from '@netscript/ai/tools';
import { createAgentLoop, slidingWindowHistory } from '@netscript/ai/agent';
import { A2UI_BASIC_CATALOG_ID, createA2uiSurfaceStore } from '@netscript/ai/a2ui';
const Order = z.object({ id: z.string(), status: z.string(), total: z.number() });
const Receipt = z.object({ id: z.string() });
const id = 'SO-10480', status = 'Confirmed', model = 'model';

const locale = createLocaleSdkClientContribution();
const orders = [{ orderId: id, customerId: 'C-17', status }];
const session = orders[0];
declare const ordersApp: ServiceApp;
declare const readSummary: (id: string) => Promise<string>;
type AuthCtx = { auth: { getAccessToken(): Promise<string>; cachePartition: string } };
declare const router: any,
  config: any,
  authenticator: any,
  authPolicy: any,
  authorizer: any,
  streamToClient: (delta: string) => void,
  recordUsage: (usage: unknown) => void,
  modelProvider: any,
  messages: any,
  mailer: { send(payload: z.infer<typeof Receipt>): Promise<void> },
  ordersRouter: any;
declare const adapter: CacheStore;
const {
  descriptor,
  get: readEntry,
  set: writeEntry,
  delete: removeEntry,
  list: listByPrefix,
  close: closeStore,
} = adapter;

import { definePage } from '@netscript/fresh/builders';
declare const ordersRoute: any, ordersPartialRoute: any, OrdersTable: any, OrdersTableSkeleton: any;
declare function listOrders(input: { limit: number }): Promise<Array<z.infer<typeof Order>>>;
import type { createSingleflight as _flight } from '@netscript/kv/singleflight';

type OrderState = { status: 'placed' | 'awaiting-payment' | 'paid' | 'cancelled' };
type Placed = { id: string };
declare const kvOAuthBackend: AuthBackendPort, CheckoutForm: any;
const checkoutSchema = z.object({ total: z.number() });
declare const ordersApi: {
  list(): Promise<Array<z.infer<typeof Order>>>;
  create(input: z.infer<typeof checkoutSchema>): Promise<z.infer<typeof Order>>;
};
const importOrders = defineJob('import-orders')
  .payload(z.object({ source: z.string() }))
  .handler(() => Promise.resolve(createSuccessResult({ imported: true })))
  .build();
import { DEVTOOLS_FAMILY, negotiateEnvelope } from '@netscript/devtools-core';
import { encryptWebPushPayload } from '@netscript/push-webpush';
import { openA2uiStream } from '@netscript/ai/a2ui/express';
import { assertToolCallableByCaller, filterModelVisibleTools } from '@netscript/ai/mcp-apps';
import { createSkillLoader, type SkillContentSource } from '@netscript/ai/skills';
import { projectHistoryForModel } from '@netscript/fresh/ai';
import { createCommandExecutor } from '@netscript/service/commands';
import { createMemoryCommandStore } from '@netscript/service/commands/testing';
declare const auth: string,
  p256dh: string,
  major: number,
  maxSteps: number,
  tag: string,
  skillSource: SkillContentSource;
declare const incoming: string[];
import type { CommandDefinition } from '@netscript/service/commands';
import type { MemoryCommandBusiness } from '@netscript/service/commands/testing';
import type { DefineServiceOptions } from '@netscript/service';
declare const reserve: CommandDefinition<
  'orders.reserve',
  { units: number },
  { units: number },
  MemoryCommandBusiness
>;
declare const authentication: DefineServiceOptions['auth'];

import { defineCommand, jsonCodec } from '@netscript/service/commands';
declare const orderId: string, fail: boolean, interruption: Error;
declare let calls: number;
const codec = jsonCodec(z.object({ units: z.number() }));
