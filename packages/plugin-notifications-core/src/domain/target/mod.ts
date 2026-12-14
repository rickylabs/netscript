/**
 * Target, endpoint generation, binding, inbox, preferences, outbox, and ledger domain exports.
 *
 * @module
 */

export {
  DEFAULT_TENANT_KEY,
  isAddressChannelDeliveryIntent,
  isPushDeliveryIntent,
  normalizeTenantKey,
} from './types.ts';
export {
  EARLY_404_GRACE_SECONDS,
  evaluateEndpointOutcomeTransition,
  PROBATION_404_RETIRE_WINDOW_SECONDS,
} from './transitions.ts';

export type {
  AddressChannelDeliveryIntentRecord,
  AddressChannelOwner,
  BaseDeliveryIntentRecord,
  ChannelPreferencePatch,
  ChannelPreferenceToggles,
  DeliveryIntentRecord,
  DeliveryIntentStatus,
  DeliveryLedgerEntry,
  DeliveryLedgerOutcomeStatus,
  DeliveryReceiptStatus,
  DeliveryRecoveryRecord,
  InboxCounts,
  InboxItemActionRecord,
  InboxItemRecord,
  InboxPreferencesDocument,
  InboxPreferencesPatch,
  InboxQuietHoursConfig,
  InboxTabId,
  NotificationBindingOwner,
  NotificationBindingRecord,
  NotificationBindingStatus,
  NotificationPlatform,
  NotificationRecipient,
  PushDeliveryIntentRecord,
  PushEndpointRecord,
  PushEndpointStatus,
  RevokeBindingResult,
} from './types.ts';

export type { EndpointTransitionDecision, EndpointTransitionEvent } from './transitions.ts';
