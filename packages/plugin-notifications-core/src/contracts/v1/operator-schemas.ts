/**
 * Explicit `--isolatedDeclarations`-safe Zod v4 schemas for `#2917` operator delivery-problem
 * controls: suppressions, distributed provider holds, quarantined ambiguous sends, and tenant
 * channel health inspection.
 *
 * @module
 */

import { z } from 'zod';

/** Wire schema for hierarchical suppression scopes. */
export const SuppressionScopeSchema: z.ZodDiscriminatedUnion<
  readonly [
    z.ZodObject<{ level: z.ZodLiteral<'all_channels'> }>,
    z.ZodObject<{
      level: z.ZodLiteral<'channel'>;
      channel: z.ZodEnum<{ email: 'email'; sms: 'sms' }>;
    }>,
    z.ZodObject<{
      level: z.ZodLiteral<'category'>;
      channel: z.ZodEnum<{ email: 'email'; sms: 'sms' }>;
      category: z.ZodString;
    }>,
  ]
> = z.discriminatedUnion('level', [
  z.object({ level: z.literal('all_channels') }),
  z.object({ level: z.literal('channel'), channel: z.enum(['email', 'sms']) }),
  z.object({
    level: z.literal('category'),
    channel: z.enum(['email', 'sms']),
    category: z.string().min(1),
  }),
]);

/** Redacted suppression record returned to operators (zero raw email/phone PII). */
export const WireSuppressionRecordSchema: z.ZodObject<{
  tenantKey: z.ZodString;
  channel: z.ZodEnum<{ email: 'email'; sms: 'sms' }>;
  recipientDigest: z.ZodString;
  reason: z.ZodEnum<{
    hard_bounce: 'hard_bounce';
    complaint: 'complaint';
    unsubscribe: 'unsubscribe';
    carrier_stop: 'carrier_stop';
    manual: 'manual';
  }>;
  scope: typeof SuppressionScopeSchema;
  sourceProvider: z.ZodOptional<z.ZodString>;
  sourceEventId: z.ZodOptional<z.ZodString>;
  createdAt: z.ZodString;
}> = z.object({
  tenantKey: z.string(),
  channel: z.enum(['email', 'sms']),
  recipientDigest: z.string(),
  reason: z.enum(['hard_bounce', 'complaint', 'unsubscribe', 'carrier_stop', 'manual']),
  scope: SuppressionScopeSchema,
  sourceProvider: z.string().optional(),
  sourceEventId: z.string().optional(),
  createdAt: z.string(),
});

/** Input for `operatorListSuppressions`. */
export const ListSuppressionsInputSchema: z.ZodObject<{
  channel: z.ZodOptional<z.ZodEnum<{ email: 'email'; sms: 'sms' }>>;
  cursor: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}> = z.object({
  channel: z.enum(['email', 'sms']).optional(),
  cursor: z.string().nullable().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Output for `operatorListSuppressions`. */
export const ListSuppressionsOutputSchema: z.ZodObject<{
  items: z.ZodArray<typeof WireSuppressionRecordSchema>;
  nextCursor: z.ZodNullable<z.ZodString>;
}> = z.object({
  items: z.array(WireSuppressionRecordSchema),
  nextCursor: z.string().nullable(),
});

/**
 * Input for `operatorRemoveSuppression`.
 * Omit `scope` to remove ALL scopes (`all_channels`, `channel`, and `category`) written for that
 * `(tenantKey, channel, recipientDigest)` (for example, all 3 scopes written by a hard bounce).
 */
export const RemoveSuppressionInputSchema: z.ZodObject<{
  channel: z.ZodEnum<{ email: 'email'; sms: 'sms' }>;
  recipientDigest: z.ZodString;
  scope: z.ZodOptional<typeof SuppressionScopeSchema>;
}> = z.object({
  channel: z.enum(['email', 'sms']),
  recipientDigest: z.string().min(1),
  scope: SuppressionScopeSchema.optional(),
});

/** Output for `operatorRemoveSuppression`. */
export const RemoveSuppressionOutputSchema: z.ZodObject<{
  ok: z.ZodBoolean;
  removedCount: z.ZodNumber;
}> = z.object({
  ok: z.boolean(),
  removedCount: z.number().int().nonnegative(),
});

/** Wire schema for an active distributed provider hold (`402` wallet / `429` quota). */
export const WireProviderHoldSchema: z.ZodObject<{
  tenantKey: z.ZodString;
  channel: z.ZodEnum<{ email: 'email'; sms: 'sms' }>;
  provider: z.ZodString;
  routeIdentity: z.ZodString;
  reasonCode: z.ZodEnum<
    { wallet_exhausted: 'wallet_exhausted'; quota_exhausted: 'quota_exhausted' }
  >;
  holdUntil: z.ZodString;
  updatedAt: z.ZodString;
}> = z.object({
  tenantKey: z.string(),
  channel: z.enum(['email', 'sms']),
  provider: z.string(),
  routeIdentity: z.string(),
  reasonCode: z.enum(['wallet_exhausted', 'quota_exhausted']),
  holdUntil: z.string(),
  updatedAt: z.string(),
});

/** Input for `operatorListProviderHolds`. */
export const ListProviderHoldsInputSchema: z.ZodObject<{
  channel: z.ZodOptional<z.ZodEnum<{ email: 'email'; sms: 'sms' }>>;
}> = z.object({
  channel: z.enum(['email', 'sms']).optional(),
});

/** Output for `operatorListProviderHolds`. */
export const ListProviderHoldsOutputSchema: z.ZodObject<{
  holds: z.ZodArray<typeof WireProviderHoldSchema>;
}> = z.object({
  holds: z.array(WireProviderHoldSchema),
});

/** Input for `operatorReleaseProviderHold`. */
export const ReleaseProviderHoldInputSchema: z.ZodObject<{
  channel: z.ZodEnum<{ email: 'email'; sms: 'sms' }>;
  provider: z.ZodString;
  routeIdentity: z.ZodString;
}> = z.object({
  channel: z.enum(['email', 'sms']),
  provider: z.string().min(1),
  routeIdentity: z.string().min(1),
});

/** Output for `operatorReleaseProviderHold`. */
export const ReleaseProviderHoldOutputSchema: z.ZodObject<{
  released: z.ZodBoolean;
}> = z.object({
  released: z.boolean(),
});

/** Redacted summary of a quarantined `ambiguous` delivery intent (`#2917`). */
export const WireQuarantinedIntentSchema: z.ZodObject<{
  deliveryId: z.ZodString;
  notificationId: z.ZodString;
  channel: z.ZodEnum<{ push: 'push'; email: 'email'; sms: 'sms' }>;
  provider: z.ZodString;
  auditRecipientDigest: z.ZodString;
  attemptCount: z.ZodNumber;
  reasonCode: z.ZodOptional<z.ZodString>;
  retryPolicy: z.ZodOptional<
    z.ZodEnum<{
      same_idempotency_key_only: 'same_idempotency_key_only';
      manual_or_webhook_only: 'manual_or_webhook_only';
    }>
  >;
  providerMessageId: z.ZodOptional<z.ZodString>;
  clientMessageId: z.ZodOptional<z.ZodString>;
  expiresAt: z.ZodString;
  updatedAt: z.ZodString;
}> = z.object({
  deliveryId: z.string(),
  notificationId: z.string(),
  channel: z.enum(['push', 'email', 'sms']),
  provider: z.string(),
  auditRecipientDigest: z.string(),
  attemptCount: z.number().int().nonnegative(),
  reasonCode: z.string().optional(),
  retryPolicy: z.enum(['same_idempotency_key_only', 'manual_or_webhook_only']).optional(),
  providerMessageId: z.string().optional(),
  clientMessageId: z.string().optional(),
  expiresAt: z.string(),
  updatedAt: z.string(),
});

/** Input for `operatorListQuarantinedIntents`. */
export const ListQuarantinedIntentsInputSchema: z.ZodObject<{
  channel: z.ZodOptional<z.ZodEnum<{ push: 'push'; email: 'email'; sms: 'sms' }>>;
  limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}> = z.object({
  channel: z.enum(['push', 'email', 'sms']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Output for `operatorListQuarantinedIntents`. */
export const ListQuarantinedIntentsOutputSchema: z.ZodObject<{
  intents: z.ZodArray<typeof WireQuarantinedIntentSchema>;
}> = z.object({
  intents: z.array(WireQuarantinedIntentSchema),
});

/** Input for `operatorReleaseQuarantinedIntent`. */
export const ReleaseQuarantinedIntentInputSchema: z.ZodObject<{
  deliveryId: z.ZodString;
  forceFreshAttempt: z.ZodOptional<z.ZodBoolean>;
}> = z.object({
  deliveryId: z.string().min(1),
  forceFreshAttempt: z.boolean().optional(),
});

/** Input for `operatorAbandonQuarantinedIntent`. */
export const AbandonQuarantinedIntentInputSchema: z.ZodObject<{
  deliveryId: z.ZodString;
  reason: z.ZodOptional<z.ZodString>;
}> = z.object({
  deliveryId: z.string().min(1),
  reason: z.string().max(256).optional(),
});

/** Output for quarantined intent release or abandon operations. */
export const OperatorIntentActionOutputSchema: z.ZodObject<{
  ok: z.ZodBoolean;
  deliveryId: z.ZodString;
}> = z.object({
  ok: z.boolean(),
  deliveryId: z.string(),
});

/** Input for `operatorGetChannelHealth` (`#2917` point 3). */
export const GetChannelHealthInputSchema: z.ZodObject<{
  channel: z.ZodOptional<z.ZodEnum<{ push: 'push'; email: 'email'; sms: 'sms' }>>;
}> = z.object({
  channel: z.enum(['push', 'email', 'sms']).optional(),
});

/** Single-read tenant delivery-problem health summary (`#2917` point 3). */
export const GetChannelHealthOutputSchema: z.ZodObject<{
  channel: z.ZodEnum<{ push: 'push'; email: 'email'; sms: 'sms' }>;
  healthStatus: z.ZodEnum<{ healthy: 'healthy'; degraded: 'degraded'; halted: 'halted' }>;
  openBreakers: z.ZodArray<
    z.ZodObject<{
      provider: z.ZodString;
      credentialId: z.ZodString;
      relayOrigin: z.ZodString;
      state: z.ZodEnum<{ open: 'open'; half_open: 'half_open' }>;
      failureCount: z.ZodNumber;
      cooldownUntil: z.ZodOptional<z.ZodString>;
    }>
  >;
  activeHolds: z.ZodArray<typeof WireProviderHoldSchema>;
  suppressedCount: z.ZodNumber;
  quarantinedCount: z.ZodNumber;
  recentTerminalFailuresByReason: z.ZodRecord<z.ZodString, z.ZodNumber>;
}> = z.object({
  channel: z.enum(['push', 'email', 'sms']),
  healthStatus: z.enum(['healthy', 'degraded', 'halted']),
  openBreakers: z.array(
    z.object({
      provider: z.string(),
      credentialId: z.string(),
      relayOrigin: z.string(),
      state: z.enum(['open', 'half_open']),
      failureCount: z.number().int().nonnegative(),
      cooldownUntil: z.string().optional(),
    }),
  ),
  activeHolds: z.array(WireProviderHoldSchema),
  suppressedCount: z.number().int().nonnegative(),
  quarantinedCount: z.number().int().nonnegative(),
  recentTerminalFailuresByReason: z.record(z.string(), z.number().int().nonnegative()),
});
