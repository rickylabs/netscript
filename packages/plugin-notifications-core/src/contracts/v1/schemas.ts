/**
 * Explicit `--isolatedDeclarations`-safe Zod v4 wire schemas for the v1 notifications oRPC contract.
 *
 * @module
 */

import { z } from 'zod';

/** Empty input schema for parameterless GET routes. */
export const EmptyInputSchema: z.ZodObject<Record<never, never>> = z.object({});

/** Generic boolean acknowledgement response. */
export const AckOutputSchema: z.ZodObject<{
  ok: z.ZodBoolean;
  updatedCount: z.ZodOptional<z.ZodNumber>;
}> = z.object({
  ok: z.boolean(),
  updatedCount: z.number().int().nonnegative().optional(),
});

/** Wire representation of one inbox action. */
export const WireInboxActionSchema: z.ZodObject<{
  id: z.ZodString;
  label: z.ZodString;
  style: z.ZodEnum<{ primary: 'primary'; secondary: 'secondary'; destructive: 'destructive' }>;
  confirm: z.ZodOptional<z.ZodBoolean>;
  state: z.ZodEnum<{ idle: 'idle'; pending: 'pending'; completed: 'completed'; failed: 'failed' }>;
  resultSummary: z.ZodOptional<z.ZodString>;
}> = z.object({
  id: z.string(),
  label: z.string(),
  style: z.enum(['primary', 'secondary', 'destructive']),
  confirm: z.boolean().optional(),
  state: z.enum(['idle', 'pending', 'completed', 'failed']),
  resultSummary: z.string().optional(),
});

/** Wire representation of one inbox notification item. */
export const WireInboxItemSchema: z.ZodObject<{
  id: z.ZodString;
  version: z.ZodNumber;
  contractVersion: z.ZodNumber;
  kind: z.ZodString;
  category: z.ZodString;
  severity: z.ZodEnum<{ info: 'info'; success: 'success'; warning: 'warning'; urgent: 'urgent' }>;
  title: z.ZodString;
  body: z.ZodOptional<z.ZodString>;
  href: z.ZodOptional<z.ZodString>;
  icon: z.ZodOptional<z.ZodString>;
  avatarUrl: z.ZodOptional<z.ZodString>;
  createdAt: z.ZodString;
  seenAt: z.ZodNullable<z.ZodString>;
  readAt: z.ZodNullable<z.ZodString>;
  archivedAt: z.ZodNullable<z.ZodString>;
  snoozedUntil: z.ZodNullable<z.ZodString>;
  deliveredChannels: z.ZodArray<
    z.ZodEnum<{ in_app: 'in_app'; push: 'push'; email: 'email'; sms: 'sms' }>
  >;
  actions: z.ZodOptional<z.ZodArray<typeof WireInboxActionSchema>>;
  payload: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}> = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  contractVersion: z.number().int().positive(),
  kind: z.string(),
  category: z.string(),
  severity: z.enum(['info', 'success', 'warning', 'urgent']),
  title: z.string(),
  body: z.string().optional(),
  href: z.string().optional(),
  icon: z.string().optional(),
  avatarUrl: z.string().optional(),
  createdAt: z.string(),
  seenAt: z.string().nullable(),
  readAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  snoozedUntil: z.string().nullable(),
  deliveredChannels: z.array(z.enum(['in_app', 'push', 'email', 'sms'])),
  actions: z.array(WireInboxActionSchema).optional(),
  payload: z.record(z.string(), z.unknown()),
});

/** Wire counts for inbox tabs. */
export const InboxCountsOutputSchema: z.ZodObject<{
  all: z.ZodNumber;
  unread: z.ZodNumber;
  snoozed: z.ZodNumber;
  archived: z.ZodNumber;
}> = z.object({
  all: z.number().int().nonnegative(),
  unread: z.number().int().nonnegative(),
  snoozed: z.number().int().nonnegative(),
  archived: z.number().int().nonnegative(),
});

/** Input for `listInbox`. */
export const ListInboxInputSchema: z.ZodObject<{
  tab: z.ZodOptional<
    z.ZodEnum<{ all: 'all'; unread: 'unread'; snoozed: 'snoozed'; archived: 'archived' }>
  >;
  cursor: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
  includeCounts: z.ZodOptional<z.ZodType<boolean, unknown>>;
}> = z.object({
  tab: z.enum(['all', 'unread', 'snoozed', 'archived']).optional(),
  cursor: z.string().nullable().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  includeCounts: z.union([
    z.boolean(),
    z.enum(['true', 'false']).transform((v) => v === 'true'),
  ]).optional(),
});

/** Output for `listInbox`. */
export const ListInboxOutputSchema: z.ZodObject<{
  items: z.ZodArray<typeof WireInboxItemSchema>;
  nextCursor: z.ZodNullable<z.ZodString>;
  counts: z.ZodOptional<typeof InboxCountsOutputSchema>;
}> = z.object({
  items: z.array(WireInboxItemSchema),
  nextCursor: z.string().nullable(),
  counts: InboxCountsOutputSchema.optional(),
});

/** Input for batch ID transitions (`markSeen`, `markRead`, `markUnread`, `archive`, `unarchive`). */
export const MarkIdsInputSchema: z.ZodObject<{
  ids: z.ZodArray<z.ZodString>;
}> = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
});

/** Input for `snooze` (validates strict ISO-8601 UTC/offset instant). */
export const SnoozeInputSchema: z.ZodObject<{
  id: z.ZodString;
  snoozedUntil: z.ZodString;
}> = z.object({
  id: z.string().min(1),
  snoozedUntil: z.string().datetime({ offset: true }),
});

/** Single ID input (`unsnooze`, `revokeTarget`). */
export const IdInputSchema: z.ZodObject<{
  id: z.ZodString;
}> = z.object({
  id: z.string().min(1),
});

/** Input for principal `sendTestTarget` (supports caller-supplied idempotency key). */
export const SendTestTargetInputSchema: z.ZodObject<{
  id: z.ZodString;
  idempotencyKey: z.ZodOptional<z.ZodString>;
}> = z.object({
  id: z.string().min(1),
  idempotencyKey: z.string().min(1).optional(),
});

/** Input for `operatorSendTest` (tenant-scoped operator test push with explicit confirmation). */
export const OperatorSendTestInputSchema: z.ZodObject<{
  bindingId: z.ZodString;
  dryRun: z.ZodOptional<z.ZodBoolean>;
  confirmed: z.ZodOptional<z.ZodBoolean>;
  idempotencyKey: z.ZodOptional<z.ZodString>;
}> = z.object({
  bindingId: z.string().min(1),
  dryRun: z.boolean().optional(),
  confirmed: z.boolean().optional(),
  idempotencyKey: z.string().min(1).optional(),
});

/** Output wrapping one inbox item. */
export const InboxItemOutputSchema: z.ZodObject<{
  item: typeof WireInboxItemSchema;
}> = z.object({
  item: WireInboxItemSchema,
});

/** Input for `invokeAction`. */
export const InvokeActionInputSchema: z.ZodObject<{
  notificationId: z.ZodString;
  actionId: z.ZodString;
  actionIdempotencyKey: z.ZodString;
  input: z.ZodOptional<z.ZodUnknown>;
}> = z.object({
  notificationId: z.string().min(1),
  actionId: z.string().min(1),
  actionIdempotencyKey: z.string().min(1),
  input: z.unknown().optional(),
});

/** Output for `invokeAction`. */
export const InvokeActionOutputSchema: z.ZodObject<{
  ok: z.ZodBoolean;
  replayed: z.ZodBoolean;
  summary: z.ZodOptional<z.ZodString>;
  item: typeof WireInboxItemSchema;
}> = z.object({
  ok: z.boolean(),
  replayed: z.boolean(),
  summary: z.string().optional(),
  item: WireInboxItemSchema,
});

/** Quiet-hours preferences schema. */
export const QuietHoursSchema: z.ZodObject<{
  enabled: z.ZodBoolean;
  timeZone: z.ZodString;
  startTime: z.ZodString;
  endTime: z.ZodString;
  daysOfWeek: z.ZodArray<z.ZodNumber>;
}> = z.object({
  enabled: z.boolean(),
  timeZone: z.string().min(1),
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  daysOfWeek: z.array(z.number().int().min(1).max(7)),
});

/** Output for `getPreferences` / `updatePreferences`. */
export const PreferencesOutputSchema: z.ZodObject<{
  schemaVersion: z.ZodLiteral<1>;
  version: z.ZodNumber;
  locale: z.ZodOptional<z.ZodString>;
  globalMuted: z.ZodBoolean;
  channels: z.ZodObject<{
    in_app: z.ZodBoolean;
    push: z.ZodBoolean;
    email: z.ZodOptional<z.ZodBoolean>;
    sms: z.ZodOptional<z.ZodBoolean>;
  }>;
  categories: z.ZodRecord<
    z.ZodString,
    z.ZodObject<{
      in_app: z.ZodBoolean;
      push: z.ZodBoolean;
      email: z.ZodOptional<z.ZodBoolean>;
      sms: z.ZodOptional<z.ZodBoolean>;
    }>
  >;
  quietHours: z.ZodOptional<typeof QuietHoursSchema>;
  updatedAt: z.ZodString;
}> = z.object({
  schemaVersion: z.literal(1),
  version: z.number().int().nonnegative(),
  locale: z.string().optional(),
  globalMuted: z.boolean(),
  channels: z.object({
    in_app: z.boolean(),
    push: z.boolean(),
    email: z.boolean().optional(),
    sms: z.boolean().optional(),
  }),
  categories: z.record(
    z.string(),
    z.object({
      in_app: z.boolean(),
      push: z.boolean(),
      email: z.boolean().optional(),
      sms: z.boolean().optional(),
    }),
  ),
  quietHours: QuietHoursSchema.optional(),
  updatedAt: z.string(),
});

/** Input for `updatePreferences` (partial channel flags deep-merged per category). */
export const UpdatePreferencesInputSchema: z.ZodObject<{
  expectedVersion: z.ZodOptional<z.ZodNumber>;
  locale: z.ZodOptional<z.ZodString>;
  globalMuted: z.ZodOptional<z.ZodBoolean>;
  channels: z.ZodOptional<
    z.ZodObject<{
      in_app: z.ZodOptional<z.ZodBoolean>;
      push: z.ZodOptional<z.ZodBoolean>;
      email: z.ZodOptional<z.ZodBoolean>;
      sms: z.ZodOptional<z.ZodBoolean>;
    }>
  >;
  categories: z.ZodOptional<
    z.ZodRecord<
      z.ZodString,
      z.ZodObject<{
        in_app: z.ZodOptional<z.ZodBoolean>;
        push: z.ZodOptional<z.ZodBoolean>;
        email: z.ZodOptional<z.ZodBoolean>;
        sms: z.ZodOptional<z.ZodBoolean>;
      }>
    >
  >;
  quietHours: z.ZodOptional<typeof QuietHoursSchema>;
}> = z.object({
  expectedVersion: z.number().int().nonnegative().optional(),
  locale: z.string().optional(),
  globalMuted: z.boolean().optional(),
  channels: z.object({
    in_app: z.boolean().optional(),
    push: z.boolean().optional(),
    email: z.boolean().optional(),
    sms: z.boolean().optional(),
  }).optional(),
  categories: z.record(
    z.string(),
    z.object({
      in_app: z.boolean().optional(),
      push: z.boolean().optional(),
      email: z.boolean().optional(),
      sms: z.boolean().optional(),
    }),
  ).optional(),
  quietHours: QuietHoursSchema.optional(),
});

/** Input for principal push target registration. */
export const RegisterTargetInputSchema: z.ZodObject<{
  provider: z.ZodString;
  address: z.ZodUnknown;
  deviceId: z.ZodString;
  deviceLabel: z.ZodOptional<z.ZodString>;
  platform: z.ZodOptional<
    z.ZodEnum<{
      web: 'web';
      ios_pwa: 'ios_pwa';
      android_web: 'android_web';
      android_native: 'android_native';
      ios_native: 'ios_native';
      desktop: 'desktop';
    }>
  >;
}> = z.object({
  provider: z.string().min(1),
  address: z.unknown(),
  deviceId: z.string().min(1),
  deviceLabel: z.string().optional(),
  platform: z.enum(['web', 'ios_pwa', 'android_web', 'android_native', 'ios_native', 'desktop'])
    .optional(),
});

/** Output for a registered push binding (zero raw secrets/endpoints). */
export const TargetBindingOutputSchema: z.ZodObject<{
  bindingId: z.ZodString;
  deviceId: z.ZodString;
  deviceLabel: z.ZodOptional<z.ZodString>;
  platform: z.ZodOptional<z.ZodString>;
  provider: z.ZodString;
  endpointGeneration: z.ZodNumber;
  status: z.ZodString;
  lastActiveAt: z.ZodNullable<z.ZodString>;
}> = z.object({
  bindingId: z.string(),
  deviceId: z.string(),
  deviceLabel: z.string().optional(),
  platform: z.string().optional(),
  provider: z.string(),
  endpointGeneration: z.number().int().positive(),
  status: z.string(),
  lastActiveAt: z.string().nullable(),
});

/** Output for `listTargets`. */
export const ListTargetsOutputSchema: z.ZodObject<{
  targets: z.ZodArray<typeof TargetBindingOutputSchema>;
}> = z.object({
  targets: z.array(TargetBindingOutputSchema),
});

/** Output for server-side binding revocation (zero cross-tenant counts). */
export const RevokeBindingOutputSchema: z.ZodObject<{
  revoked: z.ZodBoolean;
}> = z.object({
  revoked: z.boolean(),
});

/** Input for capability status check (mandatory nonce + fresh proof). */
export const CapabilityStatusInputSchema: z.ZodObject<{
  capabilityScope: z.ZodString;
  proof: z.ZodString;
  nonce: z.ZodString;
}> = z.object({
  capabilityScope: z.string().min(1),
  proof: z.string().min(1),
  nonce: z.string().min(8),
});

/** Output for capability status check. */
export const CapabilityStatusOutputSchema: z.ZodObject<{
  enrolled: z.ZodBoolean;
  activeBindings: z.ZodArray<typeof TargetBindingOutputSchema>;
}> = z.object({
  enrolled: z.boolean(),
  activeBindings: z.array(TargetBindingOutputSchema),
});

/** Input for capability push registration (mandatory nonce + fresh proof). */
export const CapabilityRegisterInputSchema: z.ZodObject<{
  capabilityScope: z.ZodString;
  proof: z.ZodString;
  nonce: z.ZodString;
  provider: z.ZodString;
  address: z.ZodUnknown;
  deviceId: z.ZodString;
  deviceLabel: z.ZodOptional<z.ZodString>;
  platform: z.ZodOptional<z.ZodString>;
}> = z.object({
  capabilityScope: z.string().min(1),
  proof: z.string().min(1),
  nonce: z.string().min(8),
  provider: z.string().min(1),
  address: z.unknown(),
  deviceId: z.string().min(1),
  deviceLabel: z.string().optional(),
  platform: z.string().optional(),
});

/** Input for capability push revocation (mandatory nonce + fresh proof). */
export const CapabilityRevokeInputSchema: z.ZodObject<{
  capabilityScope: z.ZodString;
  proof: z.ZodString;
  nonce: z.ZodString;
  bindingId: z.ZodString;
}> = z.object({
  capabilityScope: z.string().min(1),
  proof: z.string().min(1),
  nonce: z.string().min(8),
  bindingId: z.string().min(1),
});

/** Redacted delivery outcome output. */
export const DeliveryOutcomeOutputSchema: z.ZodObject<{
  status: z.ZodString;
  provider: z.ZodOptional<z.ZodString>;
  httpStatus: z.ZodOptional<z.ZodNumber>;
  reasonCode: z.ZodOptional<z.ZodString>;
}> = z.object({
  status: z.string(),
  provider: z.string().optional(),
  httpStatus: z.number().int().optional(),
  reasonCode: z.string().optional(),
});

/** Input for operator ledger inspection. */
export const ListLedgerInputSchema: z.ZodObject<{
  notificationId: z.ZodOptional<z.ZodString>;
  channel: z.ZodOptional<z.ZodEnum<{ in_app: 'in_app'; push: 'push'; email: 'email'; sms: 'sms' }>>;
  provider: z.ZodOptional<z.ZodString>;
  outcomeStatus: z.ZodOptional<z.ZodString>;
  cursor: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}> = z.object({
  notificationId: z.string().optional(),
  channel: z.enum(['in_app', 'push', 'email', 'sms']).optional(),
  provider: z.string().optional(),
  outcomeStatus: z.string().optional(),
  cursor: z.string().nullable().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Output for operator ledger inspection. */
export const ListLedgerOutputSchema: z.ZodObject<{
  entries: z.ZodArray<
    z.ZodObject<{
      id: z.ZodString;
      deliveryId: z.ZodString;
      notificationId: z.ZodString;
      recipientDigest: z.ZodString;
      channel: z.ZodEnum<{ in_app: 'in_app'; push: 'push'; email: 'email'; sms: 'sms' }>;
      entryKind: z.ZodOptional<
        z.ZodEnum<{ attempt: 'attempt'; receipt: 'receipt'; operator_action: 'operator_action' }>
      >;
      provider: z.ZodOptional<z.ZodString>;
      providerMessageId: z.ZodOptional<z.ZodString>;
      relayOrigin: z.ZodOptional<z.ZodString>;
      httpStatus: z.ZodOptional<z.ZodNumber>;
      outcomeStatus: z.ZodString;
      reasonCode: z.ZodOptional<z.ZodString>;
      ttlSeconds: z.ZodOptional<z.ZodNumber>;
      segmentCount: z.ZodOptional<z.ZodNumber>;
      attemptNumber: z.ZodNumber;
      traceId: z.ZodOptional<z.ZodString>;
      recordedAt: z.ZodString;
    }>
  >;
  nextCursor: z.ZodNullable<z.ZodString>;
}> = z.object({
  entries: z.array(
    z.object({
      id: z.string(),
      deliveryId: z.string(),
      notificationId: z.string(),
      recipientDigest: z.string(),
      channel: z.enum(['in_app', 'push', 'email', 'sms']),
      entryKind: z.enum(['attempt', 'receipt', 'operator_action']).optional(),
      provider: z.string().optional(),
      providerMessageId: z.string().optional(),
      relayOrigin: z.string().optional(),
      httpStatus: z.number().int().optional(),
      outcomeStatus: z.string(),
      reasonCode: z.string().optional(),
      ttlSeconds: z.number().int().optional(),
      segmentCount: z.number().int().optional(),
      attemptNumber: z.number().int(),
      traceId: z.string().optional(),
      recordedAt: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

/** Input for operator window simulation. */
export const SimulateWindowInputSchema: z.ZodObject<{
  atIso: z.ZodString;
  timeZone: z.ZodString;
  ttlSeconds: z.ZodOptional<z.ZodNumber>;
  expiresAtIso: z.ZodOptional<z.ZodString>;
  transitSkewAllowanceSeconds: z.ZodOptional<z.ZodNumber>;
  openIntervals: z.ZodOptional<
    z.ZodArray<
      z.ZodObject<{
        dayOfWeek: z.ZodNumber;
        startTime: z.ZodString;
        endTime: z.ZodString;
      }>
    >
  >;
}> = z.object({
  atIso: z.string().min(1),
  timeZone: z.string().min(1),
  ttlSeconds: z.number().int().positive().optional(),
  expiresAtIso: z.string().min(1).optional(),
  transitSkewAllowanceSeconds: z.number().int().nonnegative().optional(),
  openIntervals: z.array(
    z.object({
      dayOfWeek: z.number().int().min(1).max(7),
      startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d|24:00$/),
      endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d|24:00$/),
    }),
  ).optional(),
});

/** Output for operator window simulation. */
export const SimulateWindowOutputSchema: z.ZodObject<{
  state: z.ZodEnum<{ open: 'open'; closed: 'closed'; invalid_schedule: 'invalid_schedule' }>;
  windowEndIso: z.ZodOptional<z.ZodString>;
  nextOpenAtIso: z.ZodOptional<z.ZodString>;
  clampedTtlSeconds: z.ZodOptional<z.ZodNumber>;
  reason: z.ZodOptional<z.ZodString>;
}> = z.object({
  state: z.enum(['open', 'closed', 'invalid_schedule']),
  windowEndIso: z.string().optional(),
  nextOpenAtIso: z.string().optional(),
  clampedTtlSeconds: z.number().int().optional(),
  reason: z.string().optional(),
});

/** Strict discriminated recipient union for internal dispatch (`S-B2`). */
export const DispatchRecipientSchema: z.ZodDiscriminatedUnion<
  readonly [
    z.ZodObject<{
      type: z.ZodLiteral<'principal'>;
      principalId: z.ZodString;
      tenantKey: z.ZodOptional<z.ZodString>;
      actorId: z.ZodOptional<z.ZodString>;
      preferredBindingId: z.ZodOptional<z.ZodString>;
    }>,
    z.ZodObject<{
      type: z.ZodLiteral<'capability'>;
      capabilityScope: z.ZodString;
      grantId: z.ZodString;
      tenantKey: z.ZodOptional<z.ZodString>;
      preferredBindingId: z.ZodOptional<z.ZodString>;
    }>,
    z.ZodObject<{
      type: z.ZodLiteral<'topic'>;
      topicKey: z.ZodString;
      tenantKey: z.ZodOptional<z.ZodString>;
      excludeActorId: z.ZodOptional<z.ZodString>;
    }>,
  ]
> = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('principal'),
    principalId: z.string().min(1),
    tenantKey: z.string().min(1).optional(),
    actorId: z.string().min(1).optional(),
    preferredBindingId: z.string().min(1).optional(),
  }),
  z.strictObject({
    type: z.literal('capability'),
    capabilityScope: z.string().min(1),
    grantId: z.string().min(1),
    tenantKey: z.string().min(1).optional(),
    preferredBindingId: z.string().min(1).optional(),
  }),
  z.strictObject({
    type: z.literal('topic'),
    topicKey: z.string().min(1),
    tenantKey: z.string().min(1).optional(),
    excludeActorId: z.string().min(1).optional(),
  }),
]);

/** Input for internal dispatch. */
export const DispatchInputSchema: z.ZodObject<{
  kind: z.ZodString;
  idempotencyKey: z.ZodString;
  locale: z.ZodOptional<z.ZodString>;
  recipient: typeof DispatchRecipientSchema;
  channels: z.ZodOptional<
    z.ZodArray<z.ZodEnum<{ in_app: 'in_app'; push: 'push'; email: 'email'; sms: 'sms' }>>
  >;
  payload: z.ZodRecord<z.ZodString, z.ZodUnknown>;
  ttlSeconds: z.ZodOptional<z.ZodNumber>;
  expiresAtIso: z.ZodOptional<z.ZodString>;
  urgency: z.ZodOptional<
    z.ZodEnum<{ 'very-low': 'very-low'; low: 'low'; normal: 'normal'; high: 'high' }>
  >;
  collapseKey: z.ZodOptional<z.ZodString>;
  respectQuietHours: z.ZodOptional<z.ZodBoolean>;
  respectTenantSchedule: z.ZodOptional<z.ZodBoolean>;
  deferOutsideWindow: z.ZodOptional<z.ZodBoolean>;
}> = z.object({
  kind: z.string().min(1),
  idempotencyKey: z.string().min(1),
  locale: z.string().optional(),
  recipient: DispatchRecipientSchema,
  channels: z.array(z.enum(['in_app', 'push', 'email', 'sms'])).optional(),
  payload: z.record(z.string(), z.unknown()),
  ttlSeconds: z.number().int().positive().optional(),
  expiresAtIso: z.string().datetime({ offset: true }).optional(),
  urgency: z.enum(['very-low', 'low', 'normal', 'high']).optional(),
  collapseKey: z.string().min(1).max(64).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  respectQuietHours: z.boolean().optional(),
  respectTenantSchedule: z.boolean().optional(),
  deferOutsideWindow: z.boolean().optional(),
});

/** Summary of active push bindings skipped during dispatch because their provider is not enabled. */
export const SkippedPushBindingsSchema: z.ZodObject<{
  count: z.ZodNumber;
  providers: z.ZodArray<z.ZodString>;
}> = z.object({
  count: z.number().int().nonnegative(),
  providers: z.array(z.string().min(1)),
});

/** Output for internal dispatch. */
export const DispatchOutputSchema: z.ZodObject<{
  status: z.ZodEnum<
    { committed: 'committed'; duplicate_replay: 'duplicate_replay'; suppressed: 'suppressed' }
  >;
  notificationId: z.ZodString;
  inboxItemId: z.ZodOptional<z.ZodString>;
  queuedPushCount: z.ZodNumber;
  queuedByChannel: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodNumber>>;
  fanoutTaskId: z.ZodOptional<z.ZodString>;
  suppressedReason: z.ZodOptional<z.ZodString>;
  skippedPushBindings: z.ZodOptional<typeof SkippedPushBindingsSchema>;
}> = z.object({
  status: z.enum(['committed', 'duplicate_replay', 'suppressed']),
  notificationId: z.string(),
  inboxItemId: z.string().optional(),
  queuedPushCount: z.number().int().nonnegative(),
  queuedByChannel: z.record(z.string(), z.number().int().nonnegative()).optional(),
  fanoutTaskId: z.string().optional(),
  suppressedReason: z.string().optional(),
  skippedPushBindings: SkippedPushBindingsSchema.optional(),
});

/** Input for `upsertTopic`. */
export const UpsertTopicInputSchema: z.ZodObject<{
  topicKey: z.ZodString;
  label: z.ZodOptional<z.ZodString>;
}> = z.object({
  topicKey: z.string().min(1),
  label: z.string().optional(),
});

/** Input for `subscribeTopic` / `unsubscribeTopic`. */
export const TopicMemberInputSchema: z.ZodObject<{
  topicKey: z.ZodString;
  principalId: z.ZodString;
}> = z.object({
  topicKey: z.string().min(1),
  principalId: z.string().min(1),
});
