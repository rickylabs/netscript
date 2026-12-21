/**
 * @module
 *
 * Runtime interactive seams for `@netscript/fresh-ui`.
 *
 * These exports intentionally stay separate from the copy-based
 * registry contract. They are package-owned interactive namespaces
 * for stateful accessibility primitives.
 */

export type {
  FreshUiAttributeValue,
  FreshUiChild,
  FreshUiChildren,
  FreshUiElementProps,
  FreshUiEventHandler,
  FreshUiStyle,
} from './src/runtime/_internal/public-props.ts';

export { ActionMenu } from './src/runtime/action-menu/ActionMenu.tsx';
export type { ActionMenuNamespace } from './src/runtime/action-menu/ActionMenu.tsx';
export {
  ACTION_MENU_ITEM_INTENTS,
  ACTION_MENU_ITEM_ROLES,
  type ActionMenuContentProps,
  type ActionMenuItemIntent,
  type ActionMenuItemProps,
  type ActionMenuItemRole,
  type ActionMenuOpenChangeReason,
  type ActionMenuRootProps,
  type ActionMenuSeparatorProps,
  type ActionMenuTriggerProps,
} from './src/runtime/action-menu/action-menu.types.ts';

export { Accordion } from './src/runtime/accordion/Accordion.tsx';
export type { AccordionNamespace } from './src/runtime/accordion/Accordion.tsx';
export type {
  AccordionItemContentProps,
  AccordionItemIndicatorProps,
  AccordionItemProps,
  AccordionItemTriggerProps,
  AccordionRootProps,
} from './src/runtime/accordion/accordion.types.ts';
export { Combobox } from './src/runtime/combobox/Combobox.tsx';
export type { ComboboxNamespace } from './src/runtime/combobox/Combobox.tsx';
export type {
  ComboboxContentProps,
  ComboboxEmptyProps,
  ComboboxInputProps,
  ComboboxItemProps,
  ComboboxRootProps,
  UseComboboxOptions,
  UseComboboxReturn,
} from './src/runtime/combobox/combobox.types.ts';
export { Dialog } from './src/runtime/dialog/Dialog.tsx';
export type { DialogNamespace } from './src/runtime/dialog/Dialog.tsx';
export type {
  DialogCloseProps,
  DialogContentProps,
  DialogDescriptionProps,
  DialogRootProps,
  DialogTitleProps,
  DialogTriggerProps,
} from './src/runtime/dialog/dialog.types.ts';
export { Drawer } from './src/runtime/drawer/Drawer.tsx';
export type { DrawerNamespace } from './src/runtime/drawer/Drawer.tsx';
export type {
  DrawerCloseProps,
  DrawerContentProps,
  DrawerDescriptionProps,
  DrawerRootProps,
  DrawerTitleProps,
  DrawerTriggerProps,
} from './src/runtime/drawer/drawer.types.ts';
export { Popover } from './src/runtime/popover/Popover.tsx';
export type { PopoverNamespace } from './src/runtime/popover/Popover.tsx';
export type {
  PopoverAnchorProps,
  PopoverArrowProps,
  PopoverArrowTipProps,
  PopoverCloseProps,
  PopoverContentProps,
  PopoverDescriptionProps,
  PopoverPositionerProps,
  PopoverRootProps,
  PopoverTitleProps,
  PopoverTriggerProps,
} from './src/runtime/popover/popover.types.ts';
export { Sheet } from './src/runtime/sheet/Sheet.tsx';
export type { SheetNamespace } from './src/runtime/sheet/Sheet.tsx';
export type {
  SheetCloseProps,
  SheetContentProps,
  SheetDescriptionProps,
  SheetRootProps,
  SheetTitleProps,
  SheetTriggerProps,
} from './src/runtime/sheet/sheet.types.ts';
export { Tabs } from './src/runtime/tabs/Tabs.tsx';
export type { TabsNamespace } from './src/runtime/tabs/Tabs.tsx';
export type {
  TabsContentProps,
  TabsListProps,
  TabsRootProps,
  TabsTriggerProps,
} from './src/runtime/tabs/tabs.types.ts';
export { Tooltip } from './src/runtime/tooltip/Tooltip.tsx';
export type { TooltipNamespace } from './src/runtime/tooltip/Tooltip.tsx';
export type {
  TooltipArrowProps,
  TooltipArrowTipProps,
  TooltipContentProps,
  TooltipPositionerProps,
  TooltipRootProps,
  TooltipTriggerProps,
} from './src/runtime/tooltip/tooltip.types.ts';

export { useSecretField } from './src/runtime/secret-field/use-secret-field.ts';
export {
  deriveSecretFieldAction,
  deriveSecretFieldState,
  resolveSecretFieldSubmission,
  resolveSecretHiddenValue,
} from './src/runtime/secret-field/secret-field.utils.ts';
export type { DeriveSecretFieldStateInput } from './src/runtime/secret-field/secret-field.utils.ts';
export {
  type ResolveSecretFieldOptions,
  SECRET_FIELD_CLEAR_TOKEN,
  SECRET_FIELD_STATES,
  SECRET_FIELD_UNCHANGED_TOKEN,
  type SecretFieldAction,
  type SecretFieldButtonElementProps,
  type SecretFieldHiddenInputProps,
  type SecretFieldInputElementProps,
  type SecretFieldState,
  type SecretFieldSubmission,
  type SecretFieldUnchangedMode,
  type UseSecretFieldOptions,
  type UseSecretFieldReturn,
} from './src/runtime/secret-field/secret-field.types.ts';

export {
  keyValueFieldName,
  parseKeyValueFormData,
  validateKeyValueRows,
} from './src/runtime/key-value-editor/key-value-editor.utils.ts';
export {
  HTTP_HEADER_NAME_PATTERN,
  type KeyValueFormSubfield,
  type KeyValueParsedRow,
  type KeyValuePlainRow,
  type KeyValueRow,
  type KeyValueRowBase,
  type KeyValueRowError,
  type KeyValueRowErrorCode,
  type KeyValueSecretRow,
  type KeyValueValidationOptions,
  type ParseKeyValueFormDataOptions,
} from './src/runtime/key-value-editor/key-value-editor.types.ts';

export {
  commitChipTokens,
  evaluateChipValidation,
  normalizeChipSuggestions,
  splitChipText,
  validateEmailChip,
} from './src/runtime/chips-input/chips-input.utils.ts';
export type {
  ChipsInputInvalidBehavior,
  ChipsInputItem,
  ChipsInputRejection,
  ChipsInputSubmitFormat,
  ChipsInputSuggestion,
  ChipValidator,
  CommitChipTokensOptions,
  CommitChipTokensResult,
} from './src/runtime/chips-input/chips-input.types.ts';

export type {
  InboxCounts,
  InboxMode,
  InboxNotificationAction,
  InboxNotificationItem,
  InboxPage,
  InboxPreferencesDocument,
  InboxPreferencesPatch,
  InboxQuietHoursConfig,
  InboxRealtimeEvent,
  InboxTab,
  NotificationInboxDataSource,
  PushDeviceSummary,
  PushEnrollmentState,
  PushPermissionState,
  PushSubscriptionController,
} from './src/runtime/notifications/types.ts';
export {
  createInMemoryInboxDataSource,
  type InMemoryInbox,
  type InMemoryInboxOptions,
  isNotificationExpired,
} from './src/runtime/notifications/memory.ts';
export {
  formatInboxDateTime,
  inboxAddDays,
  type InboxClockFn,
  inboxEpochMs,
  inboxGroupDateLabel,
  inboxInstantIso,
  type InboxInstantLike,
  inboxLocalDate,
  inboxLocalMinute,
  inboxNowMs,
  notificationAge,
  type NotificationLabels,
  resolveSnoozeTime,
  safeNotificationUrl,
  type SnoozeTime,
} from './src/runtime/notifications/time.ts';
export {
  type NotificationInboxModel,
  type NotificationInboxOptions,
  type NotificationInboxSnapshot,
  useNotificationInbox,
} from './src/runtime/notifications/use-inbox.ts';
export {
  type NotificationPreferencesModel,
  type NotificationPreferencesOptions,
  type PreferencesSnapshot,
  quietHoursError,
  useNotificationPreferences,
} from './src/runtime/notifications/use-preferences.ts';
export {
  type PushSnapshot,
  type PushSubscriptionModel,
  type PushSubscriptionOptions,
  usePushSubscription,
} from './src/runtime/notifications/use-push.ts';
export {
  notificationFeedKey,
  NotificationLayer,
  type NotificationLayerProps,
  NotificationMenu,
  type NotificationMenuProps,
  notificationParts,
  NotificationTabList,
  type NotificationTabProps,
} from './src/runtime/notifications/parts.tsx';
export {
  type NotificationAnatomy,
  notificationAnatomy,
  type NotificationRowActions,
} from './src/runtime/notifications/anatomy.ts';
export {
  useWebOtpAutofill,
  type UseWebOtpAutofillOptions,
} from './src/runtime/otp/use-web-otp-autofill.ts';

export { enhanceStaticUi, type StaticUiOptions } from './src/runtime/enhance-static-ui.ts';
export {
  DialogDisclosure,
  type DisclosureProps,
  SheetDisclosure,
} from './src/runtime/dialog/Disclosure.tsx';
