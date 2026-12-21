/**
 * Closed oRPC notifications plugin contract conforming to `R-PLUGIN-SEAM`
 * (`@netscript/plugin/contract-base`), `RFC 0012`, `RFC 0013`, and `--isolatedDeclarations`.
 *
 * Uses a closed object type alias (zero string index signature) so misspelled route names fail
 * compilation, verified structurally against `BasePluginContract`.
 *
 * @module
 */

import { accessMeta, routeMeta } from '@netscript/contracts';
import { oc } from '@orpc/contract';
import type {
  AnySchema,
  ContractBuilderWithInputOutput,
  ContractBuilderWithOutput,
  ErrorMap,
  MergedErrorMap,
} from '@orpc/contract';
import type { NetScriptProcedureMeta } from '@netscript/contracts';
import { defineStreamEndpoint, type StreamEndpointContract } from '@netscript/contracts/streams';
import {
  BASE_PLUGIN_CONTRACT_ROUTES,
  BASE_PLUGIN_ERRORS,
  type BasePluginContract,
  type BasePluginDescribeRoute,
  type BasePluginErrorDefinition,
} from '@netscript/plugin/contract-base';
import { z } from 'zod';
import {
  AckOutputSchema,
  CapabilityRegisterInputSchema,
  CapabilityRevokeInputSchema,
  CapabilityStatusInputSchema,
  CapabilityStatusOutputSchema,
  DeliveryOutcomeOutputSchema,
  DispatchInputSchema,
  DispatchOutputSchema,
  EmptyInputSchema,
  IdInputSchema,
  InboxCountsOutputSchema,
  InboxItemOutputSchema,
  InvokeActionInputSchema,
  InvokeActionOutputSchema,
  ListInboxInputSchema,
  ListInboxOutputSchema,
  ListLedgerInputSchema,
  ListLedgerOutputSchema,
  ListTargetsOutputSchema,
  MarkIdsInputSchema,
  OperatorSendTestInputSchema,
  PreferencesOutputSchema,
  RegisterTargetInputSchema,
  RevokeBindingOutputSchema,
  SendTestTargetInputSchema,
  SimulateWindowInputSchema,
  SimulateWindowOutputSchema,
  SnoozeInputSchema,
  TargetBindingOutputSchema,
  TopicMemberInputSchema,
  UpdatePreferencesInputSchema,
  UpsertTopicInputSchema,
} from './schemas.ts';
import {
  AbandonQuarantinedIntentInputSchema,
  GetChannelHealthInputSchema,
  GetChannelHealthOutputSchema,
  ListProviderHoldsInputSchema,
  ListProviderHoldsOutputSchema,
  ListQuarantinedIntentsInputSchema,
  ListQuarantinedIntentsOutputSchema,
  ListSuppressionsInputSchema,
  ListSuppressionsOutputSchema,
  OperatorIntentActionOutputSchema,
  ReleaseProviderHoldInputSchema,
  ReleaseProviderHoldOutputSchema,
  ReleaseQuarantinedIntentInputSchema,
  RemoveSuppressionInputSchema,
  RemoveSuppressionOutputSchema,
} from './operator-schemas.ts';

type ContractErrorDefinition = NonNullable<ErrorMap[keyof ErrorMap]> & { readonly status: number };

function toContractErrorDefinition(definition: BasePluginErrorDefinition): ContractErrorDefinition {
  return {
    data: definition.data as AnySchema,
    message: definition.message,
    status: definition.status,
  };
}

/** Shared notifications error map extending `BASE_PLUGIN_ERRORS`. */
export const NOTIFICATIONS_ERROR_MAP: Readonly<{
  NOT_FOUND: ContractErrorDefinition;
  VALIDATION_ERROR: ContractErrorDefinition;
  INTERNAL: ContractErrorDefinition;
  UNAUTHORIZED: { status: number; message: string; data: z.ZodType<{ reason: string }> };
  FORBIDDEN: { status: number; message: string; data: z.ZodType<{ reason: string }> };
  IDEMPOTENCY_CONFLICT: {
    status: number;
    message: string;
    data: z.ZodType<{ existingId: string }>;
  };
  PREFERENCES_VERSION_CONFLICT: {
    status: number;
    message: string;
    data: z.ZodType<{ currentVersion: number }>;
  };
  TARGET_CAP_EXCEEDED: {
    status: number;
    message: string;
    data: z.ZodType<{ activeCount: number; cap: number }>;
  };
  RATE_LIMITED: {
    status: number;
    message: string;
    data: z.ZodType<{ retryAfterSeconds?: number }>;
  };
}> = {
  NOT_FOUND: toContractErrorDefinition(BASE_PLUGIN_ERRORS.NOT_FOUND),
  VALIDATION_ERROR: toContractErrorDefinition(BASE_PLUGIN_ERRORS.VALIDATION_ERROR),
  INTERNAL: toContractErrorDefinition(BASE_PLUGIN_ERRORS.INTERNAL),
  UNAUTHORIZED: {
    status: 401,
    message: 'Authentication required',
    data: z.object({ reason: z.string() }),
  },
  FORBIDDEN: {
    status: 403,
    message: 'Forbidden',
    data: z.object({ reason: z.string() }),
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    message: 'Idempotency key reused with conflicting payload',
    data: z.object({ existingId: z.string() }),
  },
  PREFERENCES_VERSION_CONFLICT: {
    status: 409,
    message: 'Preferences version conflict; refresh and retry',
    data: z.object({ currentVersion: z.number().int().nonnegative() }),
  },
  TARGET_CAP_EXCEEDED: {
    status: 409,
    message: 'Maximum active push device bindings reached',
    data: z.object({
      activeCount: z.number().int().nonnegative(),
      cap: z.number().int().positive(),
    }),
  },
  RATE_LIMITED: {
    status: 429,
    message: 'Rate limit exceeded',
    data: z.object({ retryAfterSeconds: z.number().int().nonnegative().optional() }),
  },
};

const baseContract = oc.errors(
  NOTIFICATIONS_ERROR_MAP satisfies ErrorMap,
);

type BaseErrors = MergedErrorMap<Record<never, never>, typeof NOTIFICATIONS_ERROR_MAP>;

type Route<TIn extends AnySchema, TOut extends AnySchema> = ContractBuilderWithInputOutput<
  TIn,
  TOut,
  BaseErrors
>;

type NotificationsDescribeRoute = ContractBuilderWithOutput<
  NonNullable<BasePluginDescribeRoute['~orpc']['__TOutputSchema']>['type'],
  BasePluginDescribeRoute['~orpc']['errorMap']
>;

const AUTH_NONE_META = {
  access: { authentication: 'none' },
} as const satisfies NetScriptProcedureMeta;
const AUTH_REQUIRED_META = {
  access: { authentication: 'required' },
} as const satisfies NetScriptProcedureMeta;
const OPERATOR_INSPECT_META = {
  access: {
    authentication: 'required',
    authorization: { scopes: ['notifications:inspect'] },
  },
} as const satisfies NetScriptProcedureMeta;
const OPERATOR_TEST_META = {
  access: {
    authentication: 'required',
    authorization: { scopes: ['notifications:test:send'] },
  },
} as const satisfies NetScriptProcedureMeta;
const OPERATOR_MANAGE_META = {
  access: {
    authentication: 'required',
    authorization: { scopes: ['notifications:manage'] },
  },
} as const satisfies NetScriptProcedureMeta;
const INTERNAL_SEND_META = {
  access: {
    authentication: 'required',
    audience: 'internal',
    authorization: { scopes: ['notifications:send'] },
  },
} as const satisfies NetScriptProcedureMeta;
const INTERNAL_TOPICS_META = {
  access: {
    authentication: 'required',
    audience: 'internal',
    authorization: { scopes: ['notifications:topics:write'] },
  },
} as const satisfies NetScriptProcedureMeta;

const describeRoute: NotificationsDescribeRoute = BASE_PLUGIN_CONTRACT_ROUTES.describe.meta(
  accessMeta(AUTH_NONE_META.access),
);

/**
 * Closed oRPC notifications contract shape (zero index signature so misspelled routes fail
 * type-checking).
 */
export type NotificationsContractDefinition = {
  readonly describe: NotificationsDescribeRoute;
  readonly listInbox: Route<typeof ListInboxInputSchema, typeof ListInboxOutputSchema>;
  readonly getInboxCounts: Route<typeof EmptyInputSchema, typeof InboxCountsOutputSchema>;
  readonly markSeen: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly markRead: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly markUnread: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly markAllRead: Route<typeof EmptyInputSchema, typeof AckOutputSchema>;
  readonly archive: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly unarchive: Route<typeof MarkIdsInputSchema, typeof AckOutputSchema>;
  readonly snooze: Route<typeof SnoozeInputSchema, typeof InboxItemOutputSchema>;
  readonly unsnooze: Route<typeof IdInputSchema, typeof InboxItemOutputSchema>;
  readonly invokeAction: Route<typeof InvokeActionInputSchema, typeof InvokeActionOutputSchema>;
  readonly getPreferences: Route<typeof EmptyInputSchema, typeof PreferencesOutputSchema>;
  readonly updatePreferences: Route<
    typeof UpdatePreferencesInputSchema,
    typeof PreferencesOutputSchema
  >;
  readonly registerTarget: Route<
    typeof RegisterTargetInputSchema,
    typeof TargetBindingOutputSchema
  >;
  readonly listTargets: Route<typeof EmptyInputSchema, typeof ListTargetsOutputSchema>;
  readonly revokeTarget: Route<typeof IdInputSchema, typeof RevokeBindingOutputSchema>;
  readonly sendTestTarget: Route<
    typeof SendTestTargetInputSchema,
    typeof DeliveryOutcomeOutputSchema
  >;
  readonly capabilityTargetStatus: Route<
    typeof CapabilityStatusInputSchema,
    typeof CapabilityStatusOutputSchema
  >;
  readonly capabilityTargetRegister: Route<
    typeof CapabilityRegisterInputSchema,
    typeof TargetBindingOutputSchema
  >;
  readonly capabilityTargetRevoke: Route<
    typeof CapabilityRevokeInputSchema,
    typeof RevokeBindingOutputSchema
  >;
  readonly operatorListLedger: Route<typeof ListLedgerInputSchema, typeof ListLedgerOutputSchema>;
  readonly operatorSimulateWindow: Route<
    typeof SimulateWindowInputSchema,
    typeof SimulateWindowOutputSchema
  >;
  readonly operatorSendTest: Route<
    typeof OperatorSendTestInputSchema,
    typeof DeliveryOutcomeOutputSchema
  >;
  readonly operatorListSuppressions: Route<
    typeof ListSuppressionsInputSchema,
    typeof ListSuppressionsOutputSchema
  >;
  readonly operatorRemoveSuppression: Route<
    typeof RemoveSuppressionInputSchema,
    typeof RemoveSuppressionOutputSchema
  >;
  readonly operatorListProviderHolds: Route<
    typeof ListProviderHoldsInputSchema,
    typeof ListProviderHoldsOutputSchema
  >;
  readonly operatorReleaseProviderHold: Route<
    typeof ReleaseProviderHoldInputSchema,
    typeof ReleaseProviderHoldOutputSchema
  >;
  readonly operatorListQuarantinedIntents: Route<
    typeof ListQuarantinedIntentsInputSchema,
    typeof ListQuarantinedIntentsOutputSchema
  >;
  readonly operatorReleaseQuarantinedIntent: Route<
    typeof ReleaseQuarantinedIntentInputSchema,
    typeof OperatorIntentActionOutputSchema
  >;
  readonly operatorAbandonQuarantinedIntent: Route<
    typeof AbandonQuarantinedIntentInputSchema,
    typeof OperatorIntentActionOutputSchema
  >;
  readonly operatorGetChannelHealth: Route<
    typeof GetChannelHealthInputSchema,
    typeof GetChannelHealthOutputSchema
  >;
  readonly dispatch: Route<typeof DispatchInputSchema, typeof DispatchOutputSchema>;
  readonly upsertTopic: Route<typeof UpsertTopicInputSchema, typeof AckOutputSchema>;
  readonly subscribeTopic: Route<typeof TopicMemberInputSchema, typeof AckOutputSchema>;
  readonly unsubscribeTopic: Route<typeof TopicMemberInputSchema, typeof AckOutputSchema>;
};

/** Notifications v1 oRPC contract definition (non-double-versioned relative paths). */
export const notificationsContract: NotificationsContractDefinition = {
  describe: describeRoute,
  listInbox: baseContract
    .meta(routeMeta({ method: 'GET', path: '/inbox' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(ListInboxInputSchema)
    .output(ListInboxOutputSchema),
  getInboxCounts: baseContract
    .meta(routeMeta({ method: 'GET', path: '/inbox/counts' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(EmptyInputSchema)
    .output(InboxCountsOutputSchema),
  markSeen: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/seen' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(MarkIdsInputSchema)
    .output(AckOutputSchema),
  markRead: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/read' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(MarkIdsInputSchema)
    .output(AckOutputSchema),
  markUnread: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/unread' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(MarkIdsInputSchema)
    .output(AckOutputSchema),
  markAllRead: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/read-all' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(EmptyInputSchema)
    .output(AckOutputSchema),
  archive: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/archive' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(MarkIdsInputSchema)
    .output(AckOutputSchema),
  unarchive: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/unarchive' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(MarkIdsInputSchema)
    .output(AckOutputSchema),
  snooze: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/snooze' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(SnoozeInputSchema)
    .output(InboxItemOutputSchema),
  unsnooze: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/unsnooze' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(IdInputSchema)
    .output(InboxItemOutputSchema),
  invokeAction: baseContract
    .meta(routeMeta({ method: 'POST', path: '/inbox/actions' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(InvokeActionInputSchema)
    .output(InvokeActionOutputSchema),
  getPreferences: baseContract
    .meta(routeMeta({ method: 'GET', path: '/preferences' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(EmptyInputSchema)
    .output(PreferencesOutputSchema),
  updatePreferences: baseContract
    .meta(routeMeta({ method: 'PATCH', path: '/preferences' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(UpdatePreferencesInputSchema)
    .output(PreferencesOutputSchema),
  registerTarget: baseContract
    .meta(routeMeta({ method: 'POST', path: '/targets' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(RegisterTargetInputSchema)
    .output(TargetBindingOutputSchema),
  listTargets: baseContract
    .meta(routeMeta({ method: 'GET', path: '/targets' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(EmptyInputSchema)
    .output(ListTargetsOutputSchema),
  revokeTarget: baseContract
    .meta(routeMeta({ method: 'POST', path: '/targets/revoke' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(IdInputSchema)
    .output(RevokeBindingOutputSchema),
  sendTestTarget: baseContract
    .meta(routeMeta({ method: 'POST', path: '/targets/test' }))
    .meta(accessMeta(AUTH_REQUIRED_META.access))
    .input(SendTestTargetInputSchema)
    .output(DeliveryOutcomeOutputSchema),
  capabilityTargetStatus: baseContract
    .meta(routeMeta({ method: 'POST', path: '/capability/targets/status' }))
    .meta(accessMeta(AUTH_NONE_META.access))
    .input(CapabilityStatusInputSchema)
    .output(CapabilityStatusOutputSchema),
  capabilityTargetRegister: baseContract
    .meta(routeMeta({ method: 'POST', path: '/capability/targets/register' }))
    .meta(accessMeta(AUTH_NONE_META.access))
    .input(CapabilityRegisterInputSchema)
    .output(TargetBindingOutputSchema),
  capabilityTargetRevoke: baseContract
    .meta(routeMeta({ method: 'POST', path: '/capability/targets/revoke' }))
    .meta(accessMeta(AUTH_NONE_META.access))
    .input(CapabilityRevokeInputSchema)
    .output(RevokeBindingOutputSchema),
  operatorListLedger: baseContract
    .meta(routeMeta({ method: 'GET', path: '/operator/ledger' }))
    .meta(accessMeta(OPERATOR_INSPECT_META.access))
    .input(ListLedgerInputSchema)
    .output(ListLedgerOutputSchema),
  operatorSimulateWindow: baseContract
    .meta(routeMeta({ method: 'POST', path: '/operator/simulate-window' }))
    .meta(accessMeta(OPERATOR_INSPECT_META.access))
    .input(SimulateWindowInputSchema)
    .output(SimulateWindowOutputSchema),
  operatorSendTest: baseContract
    .meta(routeMeta({ method: 'POST', path: '/operator/send-test' }))
    .meta(accessMeta(OPERATOR_TEST_META.access))
    .input(OperatorSendTestInputSchema)
    .output(DeliveryOutcomeOutputSchema),
  operatorListSuppressions: baseContract
    .meta(routeMeta({ method: 'GET', path: '/operator/suppressions' }))
    .meta(accessMeta(OPERATOR_INSPECT_META.access))
    .input(ListSuppressionsInputSchema)
    .output(ListSuppressionsOutputSchema),
  operatorRemoveSuppression: baseContract
    .meta(routeMeta({ method: 'POST', path: '/operator/suppressions/remove' }))
    .meta(accessMeta(OPERATOR_MANAGE_META.access))
    .input(RemoveSuppressionInputSchema)
    .output(RemoveSuppressionOutputSchema),
  operatorListProviderHolds: baseContract
    .meta(routeMeta({ method: 'GET', path: '/operator/holds' }))
    .meta(accessMeta(OPERATOR_INSPECT_META.access))
    .input(ListProviderHoldsInputSchema)
    .output(ListProviderHoldsOutputSchema),
  operatorReleaseProviderHold: baseContract
    .meta(routeMeta({ method: 'POST', path: '/operator/holds/release' }))
    .meta(accessMeta(OPERATOR_MANAGE_META.access))
    .input(ReleaseProviderHoldInputSchema)
    .output(ReleaseProviderHoldOutputSchema),
  operatorListQuarantinedIntents: baseContract
    .meta(routeMeta({ method: 'GET', path: '/operator/quarantined' }))
    .meta(accessMeta(OPERATOR_INSPECT_META.access))
    .input(ListQuarantinedIntentsInputSchema)
    .output(ListQuarantinedIntentsOutputSchema),
  operatorReleaseQuarantinedIntent: baseContract
    .meta(routeMeta({ method: 'POST', path: '/operator/quarantined/release' }))
    .meta(accessMeta(OPERATOR_MANAGE_META.access))
    .input(ReleaseQuarantinedIntentInputSchema)
    .output(OperatorIntentActionOutputSchema),
  operatorAbandonQuarantinedIntent: baseContract
    .meta(routeMeta({ method: 'POST', path: '/operator/quarantined/abandon' }))
    .meta(accessMeta(OPERATOR_MANAGE_META.access))
    .input(AbandonQuarantinedIntentInputSchema)
    .output(OperatorIntentActionOutputSchema),
  operatorGetChannelHealth: baseContract
    .meta(routeMeta({ method: 'GET', path: '/operator/health' }))
    .meta(accessMeta(OPERATOR_INSPECT_META.access))
    .input(GetChannelHealthInputSchema)
    .output(GetChannelHealthOutputSchema),
  dispatch: baseContract
    .meta(routeMeta({ method: 'POST', path: '/dispatch' }))
    .meta(accessMeta(INTERNAL_SEND_META.access))
    .input(DispatchInputSchema)
    .output(DispatchOutputSchema),
  upsertTopic: baseContract
    .meta(routeMeta({ method: 'POST', path: '/topics' }))
    .meta(accessMeta(INTERNAL_TOPICS_META.access))
    .input(UpsertTopicInputSchema)
    .output(AckOutputSchema),
  subscribeTopic: baseContract
    .meta(routeMeta({ method: 'POST', path: '/topics/subscribe' }))
    .meta(accessMeta(INTERNAL_TOPICS_META.access))
    .input(TopicMemberInputSchema)
    .output(AckOutputSchema),
  unsubscribeTopic: baseContract
    .meta(routeMeta({ method: 'POST', path: '/topics/unsubscribe' }))
    .meta(accessMeta(INTERNAL_TOPICS_META.access))
    .input(TopicMemberInputSchema)
    .output(AckOutputSchema),
};

// Compile-time BasePluginContract conformance verification without inheriting index signature
const _conformsToBasePluginContract: BasePluginContract = notificationsContract;
void _conformsToBasePluginContract;

/** Authenticated per-recipient SSE stream endpoint contract for the realtime inbox (`S-B3`). */
export const notificationsInboxStreamEndpoint: StreamEndpointContract<
  Record<never, never>,
  Record<never, never>,
  unknown,
  unknown
> = defineStreamEndpoint({
  id: 'notifications.inbox.stream',
  path: '/api/v1/notifications/inbox/stream',
  clientAuth: 'bearer-or-cookie',
  access: { authentication: 'required' },
});

/** Notifications v1 oRPC contract alias (pure contract-only, zero server imports). */
export const notificationsContractV1: NotificationsContractDefinition = notificationsContract;

export * from './schemas.ts';
export * from './operator-schemas.ts';

/** Alias for the context-bindable v1 implementer type. */
export type NotificationsContractV1 = typeof notificationsContractV1;
