/**
 * Compile-time canonical surface fixture proving consumers can author typed
 * pages, forms, partials, and routes using only non-deprecated canonical exports.
 */
import type { ComponentChildren } from 'preact';
import { z } from 'zod';
import { definePage, definePartial } from '../../src/application/builders/mod.ts';
import type {
  BoundGetLinkPropsInput,
  BoundLinkProps,
  ComponentLike,
  DefinedPartialRoute,
  DefinePageBuilder,
  DefinePageBuildOptions,
  DefinePageCacheEntry,
  DefinePageDefinition,
  DefinePageFormConfigFor,
  DefinePageFormHandlerContext,
  DefinePageHandlers,
  DefinePageHeaderResolver,
  DefinePageHooks,
  DefinePageLayerConfig,
  DefinePageLayerContext,
  DefinePageLayerDelivery,
  DefinePageLayerLoader,
  DefinePageLayerMap,
  DefinePageLayout,
  DefinePageLayoutContext,
  DefinePageMetaDescriptor,
  DefinePageMetaResolver,
  DefinePageMethod,
  DefinePageMethodHandler,
  DefinePageRenderContext,
  DefinePageRequestContext,
  DefinePageResourceFactory,
  DefinePageRootBuilder,
  DefinePageRoutedDefinition,
  DefinePageSchemaInput,
  DefinePageSlot,
  DefinePageSlots,
  DefinePageTelemetryConfig,
  DefinePartialOptions,
  DefineRoutedPartialOptions,
  DefineStatsPartialOptions,
  EmptyRecord,
  FreshPartialLinkAttributes,
  GetLinkPropsInput,
  InferRoutePath,
  InferRouteSearch,
  InferSchemaOutput,
  LinkProps,
  PartialRouteContext,
  PartialRouteHandler,
  PartialRouteHandlers,
  PathParamInput,
  PathParamSchema,
  SchemaParseFailure,
  SchemaParseResult,
  SchemaParseSuccess,
  SearchParamInput,
  SearchParamSchema,
  SearchParamValue,
  Simplify,
  TypedRouteTarget,
  UnknownRecord,
} from '../../src/application/builders/mod.ts';
import type { DeferPolicyInput, DeferPolicyProfile } from '../../src/application/defer/mod.ts';
import type { ErrorPrimitives } from '../../src/diagnostics/error/mod.ts';
import type {
  EnhancedFormProps,
  FormReplyHelpers,
  RuntimeFormState,
} from '../../src/application/form/mod.ts';
import type {
  BoundRouteContract,
  PairedRouteTarget,
  RouteReference,
} from '../../src/application/route/mod.ts';
import type { RouteConfig } from '@netscript/fresh-runtime/types';

type CanonicalState = { readonly requestId: string };
const formSchema: z.ZodObject<{ title: z.ZodString }> = z.object({ title: z.string().min(1) });
function CanonicalForm(_props: RuntimeFormState<z.input<typeof formSchema>>) {
  return <form />;
}

const rootBuilder: DefinePageRootBuilder<CanonicalState> = definePage<CanonicalState>();
const builtPage: DefinePageRoutedDefinition<
  CanonicalState,
  EmptyRecord,
  EmptyRecord,
  EmptyRecord,
  { form: RuntimeFormState<z.input<typeof formSchema>> }
> = rootBuilder
  .withForm('form', CanonicalForm, {
    schema: formSchema,
    csrf: false,
    mutate: (input) => ({ saved: input.title }),
  })
  .withLayout((slots) => <main>{slots.form()}</main>)
  .build({ routePattern: '/canonical/page' });

const builtHandlers: DefinePageHandlers<CanonicalState> | undefined = builtPage.handler;
const builtPartial: DefinedPartialRoute<unknown> = definePartial({
  name: 'canonical-partial',
  loader: async () => await Promise.resolve({ ready: true }),
  component: (props: { ready: boolean }) => <span>{String(props.ready)}</span>,
});
const builtConfig: RouteConfig = builtPartial.config;

export type CanonicalSurfaceSnapshot = [
  typeof builtHandlers,
  typeof builtConfig,
  ComponentChildren,
  ComponentLike<{ label: string }>,
  DefinePageBuilder<never, false>,
  DefinePageBuildOptions,
  DefinePageCacheEntry<string>,
  DefinePageDefinition<CanonicalState>,
  DefinePageFormConfigFor<never>,
  DefinePageFormHandlerContext<CanonicalState>,
  DefinePageHeaderResolver<CanonicalState>,
  DefinePageHooks<DefinePageRoutedDefinition<CanonicalState>>,
  DefinePageLayerConfig<CanonicalState>,
  DefinePageLayerContext<CanonicalState>,
  DefinePageLayerDelivery,
  DefinePageLayerLoader<CanonicalState>,
  DefinePageLayerMap,
  DefinePageLayout<CanonicalState>,
  DefinePageLayoutContext<CanonicalState>,
  DefinePageMetaDescriptor,
  DefinePageMetaResolver<CanonicalState>,
  DefinePageMethod,
  DefinePageMethodHandler<CanonicalState>,
  DefinePageRenderContext<CanonicalState>,
  DefinePageRequestContext<CanonicalState>,
  DefinePageResourceFactory<CanonicalState>,
  DefinePageSchemaInput<typeof formSchema, Record<string, never>>,
  DefinePageSlot<{ ready: boolean }>,
  DefinePageSlots<{ item: { ready: boolean } }>,
  DefinePageTelemetryConfig,
  DefinePartialOptions<{ ready: boolean }, unknown>,
  DefineRoutedPartialOptions<{ ready: boolean }, CanonicalState, EmptyRecord, EmptyRecord>,
  DefineStatsPartialOptions<{ ready: boolean }, unknown>,
  PartialRouteContext<CanonicalState, EmptyRecord, EmptyRecord>,
  PartialRouteHandler<unknown>,
  PartialRouteHandlers<unknown>,
  DeferPolicyInput,
  DeferPolicyProfile,
  ErrorPrimitives,
  EnhancedFormProps,
  FormReplyHelpers<{ title: string }, { saved: string }>,
  BoundRouteContract<{ id: string }, EmptyRecord>,
  PairedRouteTarget<{ id: string }, EmptyRecord, EmptyRecord, EmptyRecord>,
  RouteReference<{ id: string }, EmptyRecord>,
  BoundGetLinkPropsInput<TypedRouteTarget<{ id: string }>>,
  BoundLinkProps<TypedRouteTarget<{ id: string }>>,
  FreshPartialLinkAttributes,
  GetLinkPropsInput<TypedRouteTarget<{ id: string }>>,
  InferRoutePath<TypedRouteTarget<{ id: string }>>,
  InferRouteSearch<TypedRouteTarget<EmptyRecord, { q?: string }>>,
  InferSchemaOutput<typeof formSchema>,
  LinkProps<TypedRouteTarget<{ id: string }>>,
  PathParamInput,
  PathParamSchema<{ id: string }>,
  SchemaParseFailure,
  SchemaParseResult<string>,
  SchemaParseSuccess<string>,
  SearchParamInput,
  SearchParamSchema<{ q?: string }>,
  SearchParamValue,
  Simplify<{ ok: true }>,
  UnknownRecord,
];
