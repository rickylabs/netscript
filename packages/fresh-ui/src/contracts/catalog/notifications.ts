import type { ComponentContract, ContractProp } from '../component-contract.ts';

const callback: ContractProp = { kind: 'callback' };
const slot: ContractProp = { kind: 'slot' };
const collection: ContractProp = { kind: 'collection' };
const boolean: ContractProp = { kind: 'boolean' };
const text: ContractProp = { kind: 'text' };
const number: ContractProp = { kind: 'number' };
const mode: ContractProp = { kind: 'enum', values: ['standalone', 'connected'] };
const layer = {
  open: boolean,
  onClose: callback,
  anchor: slot,
  header: slot,
  children: slot,
  footer: slot,
};
const shades = ['info', 'success', 'warning', 'urgent'];
const roles = ['info/text', 'success/text', 'warning/text', 'destructive/text'];
const dialogKeys = [['Escape', 'Close and restore trigger focus']];
const activate = [['Enter/Space', 'Activate the focused button']];

function contract(
  name: string,
  props: Record<string, ContractProp>,
  parts: string,
  states: string,
  apg: string,
  keys: string[][] = activate,
  tones: string[] = [],
): ComponentContract {
  return {
    name,
    specId: 'registry:' + name,
    category: 'Notifications',
    priority: 'P1',
    shipped: true,
    props,
    parts: [
      { name: 'root' },
      ...parts.split(' ').filter(Boolean).map((name) => ({
        name,
        when: 'In the corresponding view or when content is supplied',
      })),
    ],
    attributes: {
      ...(states ? { 'data-state': { values: states.split(' ') } } : {}),
      ...(['notification-inbox', 'notification-preferences'].includes(name)
        ? { 'data-mode': { values: mode.values! } }
        : {}),
      ...(name === 'notification-item'
        ? { 'data-variant': { values: ['info', 'success', 'warning', 'destructive'] } }
        : {}),
      ...(name === 'notification-drawer'
        ? { 'data-variant': { values: ['bottom-sheet', 'side-sheet'] } }
        : {}),
      ...(name === 'notification-toast'
        ? { 'data-type': { values: ['info', 'success', 'warning', 'error'] } }
        : {}),
    },
    booleans: Object.keys(props).filter((key) => props[key] === boolean),
    slots: Object.keys(props).filter((key) => props[key] === slot).map((key) => ({
      name: key,
      part: key === 'children' ? name === 'notification-tabs' ? 'panel' : 'body' : key,
    })),
    apg,
    keyboard: keys.map(([key, action]) => ({ key, action })),
    tokenRoles: ['surface/card', 'text/fg', 'text/muted', 'border/default', ...tones],
    notes: ['RFC 2890 · Figma 926:12236. Host-owned interaction.'],
  };
}

export const notificationContracts: readonly ComponentContract[] = [
  contract(
    'notification-bell',
    {
      count: number,
      open: boolean,
      dotOnly: boolean,
      loading: boolean,
      offline: boolean,
      onClick: callback,
    },
    'trigger icon badge dot live-region',
    'zero unread overflow dot-only loading offline',
    'native button with dialog popup',
  ),
  contract(
    'notification-popover',
    layer,
    'anchor content header body footer close',
    'open closed',
    'native nonmodal popover',
    dialogKeys,
  ),
  contract(
    'notification-drawer',
    { ...layer, variant: { kind: 'enum', values: ['bottom-sheet', 'side-sheet'] } },
    'anchor backdrop content handle header body footer close',
    'open closed',
    'native modal dialog',
    dialogKeys,
  ),
  contract(
    'notification-tabs',
    { value: text, onChange: callback, counts: collection, options: collection, children: slot },
    'list tab count indicator panel',
    '',
    'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/',
    [['ArrowLeft/ArrowRight', 'Move and activate'], ['Home/End', 'Select first or last tab']],
  ),
  contract(
    'notification-feed',
    {
      inbox: collection,
      mode,
      offline: boolean,
      reconnecting: boolean,
      onOpen: callback,
      renderRows: callback,
      renderInput: callback,
      now: number,
      timeZone: text,
      locale: text,
      labels: collection,
    },
    'group group-label list empty skeleton error load-more status-banner',
    'offline reconnecting rollback load page loading loading-more ready empty',
    'feed',
    [['j/k or ArrowDown/ArrowUp', 'Focus adjacent row']],
  ),
  contract(
    'notification-item',
    {
      item: collection,
      inbox: collection,
      mode,
      onOpen: callback,
      now: number,
      timeZone: text,
      locale: text,
      labels: collection,
      renderInput: callback,
    },
    'unread-dot media body title description meta time channel-badge snooze-chip quick-actions actions unsnooze',
    'unknown-kind expired archived snoozed read seen unread',
    'focusable article',
    [['Enter', 'Open'], ['r', 'Toggle read'], ['s', 'Snooze'], ['e', 'Toggle archive']],
    roles,
  ),
  contract(
    'notification-actions',
    {
      actions: collection,
      onInvoke: callback,
      onReload: callback,
      unavailable: boolean,
      renderInput: callback,
    },
    'action confirm-bar input-form status',
    'idle confirming input-open pending completed failed conflict expired',
    'native buttons',
  ),
  contract(
    'notification-snooze-menu',
    { onSnooze: callback, timeZone: text, now: number, labels: collection },
    'trigger content preset custom-trigger custom-panel',
    'closed presets custom',
    'https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/',
    [['ArrowUp/ArrowDown', 'Focus previous or next preset'], ...dialogKeys],
  ),
  contract(
    'notification-snooze-time-field',
    {
      date: text,
      time: text,
      timeZone: text,
      now: number,
      labels: collection,
      onSnooze: callback,
      onCancel: callback,
    },
    'date time timezone error submit',
    'future past invalid dst-gap dst-overlap',
    'native time input and calendar',
  ),
  contract(
    'notification-preferences',
    { model: collection, categories: collection },
    'global-mute category-row channel-toggle quiet-hours save-status conflict-banner',
    'loading ready saving saved conflict-rebase error',
    'fieldset and switches',
    [['Space', 'Toggle channel or day']],
  ),
  contract(
    'notification-quiet-day',
    { day: number, selected: boolean, onToggle: callback },
    '',
    'selected unselected',
    'native toggle button',
  ),
  contract(
    'notification-toast',
    {
      title: text,
      body: text,
      severity: { kind: 'enum', values: shades },
      action: collection,
      onDismiss: callback,
    },
    'icon title body action dismiss',
    shades.join(' '),
    'live status or alert',
    activate,
    roles,
  ),
  contract(
    'push-permission-banner',
    { model: collection, onDismiss: callback, onDevices: callback },
    'icon title body action dismiss',
    'default prompt-pre-permission granted-unsubscribed subscribed denied unsupported ios-a2hs-required in-app-browser cap-reached subscription-error',
    'named region',
  ),
  contract(
    'push-device-list',
    { model: collection, now: number, labels: collection },
    'item device-icon label current-badge last-active test-btn revoke-btn disconnect-browser-btn',
    'devices revoke disconnect-browser',
    'native list with confirmation',
  ),
  contract(
    'notification-inbox',
    {
      dataSource: collection,
      mode,
      initialOpen: boolean,
      initialPage: collection,
      initialPreferences: collection,
      initialTab: text,
      pageSize: number,
      initialView: text,
      categories: collection,
      presentation: text,
      timeZone: text,
      locale: text,
      labels: collection,
      onOpen: callback,
      onViewAll: callback,
      renderInput: callback,
      now: callback,
    },
    '',
    'open closed',
    'dialog trigger and notification center',
    dialogKeys,
  ),
];
