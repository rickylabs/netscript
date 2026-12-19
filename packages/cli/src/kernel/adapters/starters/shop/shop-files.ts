import { TEMPLATE_KEYS, type TemplateKey } from '../../../assets/manifest.ts';

/** Files that the shop starter adds to the ordinary scaffold. */
export function shopFiles(
  app: string,
  engine: string,
): readonly (readonly [string, TemplateKey])[] {
  return [
    ['ai/assistant/chat.ts', TEMPLATE_KEYS.shopAssistant],
    ['ai/assistant/contracts.ts', TEMPLATE_KEYS.shopAssistantContract],
    ['ai/assistant/orders.ts', TEMPLATE_KEYS.shopAssistantOrders],
    ['ai/assistant/provider.ts', TEMPLATE_KEYS.shopAssistantProvider],
    ['ai/assistant/runtime.ts', TEMPLATE_KEYS.shopAssistantRuntime],
    ['ai/assistant/stream-policy.ts', TEMPLATE_KEYS.shopAssistantStreamPolicy],
    ['ai/assistant/thread-store.ts', TEMPLATE_KEYS.shopAssistantStore],
    ['ai/assistant/wire.ts', TEMPLATE_KEYS.shopAssistantWire],
    ['ai/assistant/stream-secret.ts', TEMPLATE_KEYS.shopAssistantSecret],
    ['ai/assistant/streams-host.ts', TEMPLATE_KEYS.shopAssistantStreamsHost],
    [`apps/${app}/lib/assistant.ts`, TEMPLATE_KEYS.shopAssistantLoader],
    [`apps/${app}/routes/ai.tsx`, TEMPLATE_KEYS.shopAssistantPage],
    [`apps/${app}/islands/AssistantChat.tsx`, TEMPLATE_KEYS.shopAssistantIsland],
    [`apps/${app}/routes/api/assistant/chat.ts`, TEMPLATE_KEYS.shopAssistantThreadsRoute],
    [
      `apps/${app}/routes/api/assistant/chat/[sessionId].ts`,
      TEMPLATE_KEYS.shopAssistantSessionRoute,
    ],
    [`apps/${app}/routes/api/assistant/mcp.ts`, TEMPLATE_KEYS.shopAssistantMcpRoute],
    [`apps/${app}/assets/assistant.css`, TEMPLATE_KEYS.shopAssistantCss],
    ['starter/setup.ts', TEMPLATE_KEYS.shopSetup],
    ['starter/README.md', TEMPLATE_KEYS.shopReadme],
    ['starter/resources/fulfil-order.ts', TEMPLATE_KEYS.shopWorker],
    ['starter/resources/order-saga.ts', TEMPLATE_KEYS.shopSaga],
    ['starter/resources/order.config.ts', TEMPLATE_KEYS.shopSagaConfig],
    ['starter/resources/order-webhook.ts', TEMPLATE_KEYS.shopWebhook],
    ['contracts/commerce.contract.ts', TEMPLATE_KEYS.shopContract],
    ['services/orders/src/commerce.ts', TEMPLATE_KEYS.shopService],
    [`database/${engine}/scripts/seed-commerce.ts`, TEMPLATE_KEYS.shopSeed],
    [`apps/${app}/lib/commerce.ts`, TEMPLATE_KEYS.shopLoader],
    [`apps/${app}/routes/(_components)/order-workflow.tsx`, TEMPLATE_KEYS.shopWorkflow],
    [`apps/${app}/routes/(_components)/catalogue.tsx`, TEMPLATE_KEYS.shopCatalogue],
    [`apps/${app}/assets/commerce.css`, TEMPLATE_KEYS.shopCss],
  ];
}

/** Say "orders" where the ordinary views say "records", without a second set of page templates. */
export function orderVocabulary(source: string): string {
  const copy = [
    ["'Records'", "'Orders'"],
    ["'Record'", "'Order'"],
    ["'Owner'", "'Customer'"],
    ['>Records<', '>Orders<'],
    ['>Records {', '>Orders {'],
    ['Records by week', 'Orders by week'],
    ['Weekly record counts', 'Weekly order counts'],
    ["unit=' records'", "unit=' orders'"],
    ['>Record information<', '>Order information<'],
    ['>Record timeline<', '>Order timeline<'],
    ['>Owner<', '>Customer<'],
    ['Records, amounts and activity', 'Orders, revenue and customer activity'],
    [
      'Owners, amounts and status across your workspace.',
      'Fulfilment, payments and refunds across every sales channel.',
    ],
    ['All records ', 'All orders '],
    ['Recent records', 'Recent orders'],
    ['View all records', 'View all orders'],
    ['Open Records', 'Open Orders'],
    ['Export records', 'Export orders'],
    ['Back to records', 'Back to orders'],
    ['Record details', 'Order details'],
    ['Record not found', 'Order not found'],
    ['Record search', 'Order search'],
    ['Search records, pages and actions', 'Search orders, pages and actions'],
    ['Pages · Records · Actions', 'Pages · Orders · Actions'],
    ['Matching records', 'Matching orders'],
    ['real service records', 'live orders'],
    [
      'Choose records and download a CSV from the records table.',
      'Choose orders and download a CSV from the orders table.',
    ],
    ['Available records from the current page.', 'Available orders from the current page.'],
    ["label: 'Workspace'", "label: 'Commerce'"],
    ['Record created', 'Order created'],
    ['Latest record changes', 'Latest order changes'],
    [
      'Latest events from the record activity stream.',
      'Latest events from your order activity stream.',
    ],
    ['Total amount ·', 'Net revenue ·'],
    ['Average amount ·', 'Average order value ·'],
    ["'record' : 'records'", "'order' : 'orders'"],
    ['The latest records across your workspace.', 'The latest orders across every sales channel.'],
  ] as const;
  return copy.reduce((result, [before, after]) => result.replaceAll(before, after), source);
}
