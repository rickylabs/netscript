import { assertEquals } from '@std/assert';
import {
  definePage,
  type DefinePageRootBuilder,
  type DefinePageRoutedDefinition,
  definePartial,
} from '../../src/application/builders/mod.ts';
import type { ErrorPrimitives } from '../../src/diagnostics/error/mod.ts';
import type { RuntimeFormState } from '../../src/application/form/mod.ts';
import { defineRouteContract, type PairedRouteTarget } from '../../src/application/route/mod.ts';
import type { RouteConfig } from '../../src/runtime/server/mod.ts';
import { createMockDeferPolicy, createMockRouteContext } from '../../src/testing/mod.ts';

Deno.test('README quick-start symbols are importable', () => {
  const route = defineRouteContract().bind('/orders');
  const builder: DefinePageRootBuilder = definePage();
  const ordersPage: DefinePageRoutedDefinition = builder
    .withRoute(route)
    .withMeta(() => ({ title: 'Orders' }))
    .build();

  const ordersPartial = definePartial({
    name: 'orders-list',
    loader: async () => await Promise.resolve({ ok: true }),
    component: (props: { ok: boolean }) => String(props.ok),
    errorComponent: (props: ErrorPrimitives) => props.errorTitle,
  });
  const partialConfig: RouteConfig = ordersPartial.config;

  const paired: PairedRouteTarget = defineRouteContract().bind('/orders').withPartial(
    defineRouteContract().bind('/partials/orders/list'),
  );
  const sampleFormState: RuntimeFormState<{ email: string }> | null = null;

  assertEquals(typeof ordersPage, 'object');
  assertEquals(partialConfig.skipAppWrapper, true);
  assertEquals(paired.partialHref(), '/partials/orders/list');
  assertEquals(sampleFormState, null);
  assertEquals(createMockRouteContext().routePattern, '/');
  assertEquals(createMockDeferPolicy(), 'balanced');
});
