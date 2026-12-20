import { FRESH_UI_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';

/** Deliberately reviewed additions; the historical v1 compatibility snapshot stays frozen. */
export const POST_V1_COMPONENTS: readonly string[] = [
  'button-group',
  'toggle',
  'toggle-group',
  'radio-group',
  'input-group',
  'input-otp',
  'slider',
  'calendar',
  'date-picker',
  'location-marker',
  'navigation-menu',
  'stepper',
  'menubar',
  'alert-dialog',
  'hover-card',
  'context-menu',
  'item',
  'kbd',
  'collapsible',
  'chart',
  'carousel',
  'secret-field',
  'key-value-editor',
  'chips-input',
  'scroll-area',
  'aspect-ratio',
  'direction',
  'resizable',
  'marker',
  'trace',
  'attachment',
  'message-scroller',
  'questionnaire',
  'file-path-chip',
  'attribute-chip',
  'file-tree',
  'figure',
  'toc',
  'anchor-nav',
  'ruled-grid',
  'hero',
  'action-bar',
];

/** Non-component support and agent-UI items added after the frozen v1 baseline. */
export const POST_V1_SUPPORT: readonly string[] = [
  'calendar-date',
  'menu-items',
  'a2ui-surface',
  'mcp-app-frame',
  'tool-approval-card',
  'flow-diagram',
  'sidebar-support',
  'section-navigation',
  'notification-actions',
  'notification-bell',
  'notification-drawer',
  'notification-feed',
  'notification-inbox',
  'notification-item',
  'notification-popover',
  'notification-preferences',
  'notification-quiet-day',
  'notification-snooze-menu',
  'notification-snooze-time-field',
  'notification-styles',
  'notification-tabs',
  'notification-toast',
  'push-device-list',
  'push-permission-banner',
  'netscript-icons',
];

/** Existing copies missing only their actual package runtime dependency. */
export const LEGACY_RUNTIME_DEPENDENCY_REPAIRS = [
  'alert',
  'command-palette',
  'code-block',
  'pagination',
  'mcp-ui-widget',
  'tool-call-card',
  'form-field',
  'inline-notice',
  'checkbox',
  'desktop-window-chrome',
  'dropzone',
  'model-selector',
  'search',
  'stats-grid',
  'sidebar-toggle',
  'toast',
] as const;

/** Explicit new copied dependencies for audited existing components. */
export const LEGACY_REGISTRY_DEPENDENCY_REPAIRS: Readonly<Record<string, readonly string[]>> = {
  'command-palette': ['kbd', 'spinner'],
  'mcp-ui-widget': ['mcp-app-frame'],
  'desktop-window-chrome': ['cn'],
  'desktop-tray-menu': ['cn'],
  'sidebar-shell': ['sidebar-support'],
};

/** The registry and its package-owned runtime must install at the same release. */
export const FRESH_UI_RUNTIME_DEPENDENCY: string =
  `jsr:@netscript/fresh-ui@${FRESH_UI_PACKAGE_VERSION}`;

/** Updated baseline copies also receive real consumer install/type-check coverage. */
export const AUDITED_BASELINE_COMPONENTS: readonly string[] = [
  'desktop-window-chrome',
  'desktop-tray-menu',
  'data-table',
  'stats-grid',
  'sidebar-shell',
  'page-header',
  'command-palette',
  'alert',
  'code-block',
  'label',
  'card',
  'pagination',
];
