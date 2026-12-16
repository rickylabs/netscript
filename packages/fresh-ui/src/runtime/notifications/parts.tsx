import type { ComponentChildren, TargetedKeyboardEvent, VNode } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useTabs } from '../tabs/use-tabs.ts';
import type { InboxCounts, InboxTab } from './types.ts';
import { tabs } from './memory.ts';

/** Scoped part attributes shared by headless parts and copy-owned compositions. */
export function notificationParts(
  scope: string,
): (part: string) => { 'data-scope': string; 'data-part': string } {
  return (part) => ({ 'data-scope': scope, 'data-part': part });
}

export interface NotificationLayerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly anchor?: ComponentChildren;
  readonly header?: ComponentChildren;
  readonly children: ComponentChildren;
  readonly footer?: ComponentChildren;
  readonly closeIcon?: ComponentChildren;
  readonly variant?: 'bottom-sheet' | 'side-sheet';
  readonly class?: string;
}

/** Native light dismissal on desktop, modal inertness and focus containment on touch. */
export function NotificationLayer(
  { open, onClose, anchor, header, children, footer, closeIcon, variant, class: className }:
    NotificationLayerProps,
): VNode {
  const part = notificationParts(variant ? 'notification-drawer' : 'notification-popover');
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    if (!open) return;
    const node = dialog.current ?? panel.current;
    if (!node) return;
    const trigger = root.current?.querySelector<HTMLElement>('[aria-haspopup=dialog]');
    const dismiss = () => close.current();
    const toggle = (e: Event) => {
      if ((e as ToggleEvent).newState === 'closed') dismiss();
    };
    if (dialog.current) dialog.current.showModal();
    else panel.current?.showPopover?.();
    node.addEventListener('toggle', toggle);
    node.addEventListener('cancel', dismiss);
    node.focus();
    return () => {
      const active = document.activeElement;
      const shouldRestoreFocus = !active || node.contains(active) || active === document.body;
      node.removeEventListener('toggle', toggle);
      node.removeEventListener('cancel', dismiss);
      if (node instanceof HTMLDialogElement) node.close();
      else node.hidePopover?.();
      if (shouldRestoreFocus) trigger?.focus();
    };
  }, [open, variant]);
  const content = (
    <>
      <header {...part('header')}>
        {header}
        <button {...part('close')} type='button' aria-label='Close notifications' onClick={onClose}>
          {closeIcon ?? '×'}
        </button>
      </header>
      <div {...part('body')}>{children}</div>
      {footer && <footer {...part('footer')}>{footer}</footer>}
    </>
  );
  const props = {
    ...part('content'),
    'aria-label': 'Notifications',
    tabIndex: -1,
    onKeyDown: (e: TargetedKeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    },
  };
  return (
    <div
      {...part('root')}
      ref={root}
      class={className}
      data-state={open ? 'open' : 'closed'}
      data-variant={variant}
    >
      <span {...part('anchor')}>{anchor}</span>
      {open && (variant
        ? (
          <dialog
            {...props}
            ref={dialog}
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            <div {...part('backdrop')}>
              {variant === 'bottom-sheet' && <div {...part('handle')} />}
              {content}
            </div>
          </dialog>
        )
        : <div {...props} ref={panel} role='dialog' popover='auto'>{content}</div>)}
    </div>
  );
}

/** Controlled, typed automatic-activation tabs. */
export interface NotificationTabProps<K extends string = InboxTab> {
  readonly value: K;
  readonly onChange: (value: K) => void;
  readonly counts?: InboxCounts;
  readonly options?: readonly { value: K; label: string; count?: number }[];
  readonly children?: ComponentChildren;
  readonly class?: string;
}
export function NotificationTabList<K extends string = InboxTab>(
  { value, onChange, counts, options, children, class: className }: NotificationTabProps<K>,
): VNode {
  const machine = useTabs({ value, onValueChange: (key) => onChange(key as K) });
  const part = notificationParts('notification-tabs');
  const entries = options ??
    tabs.map((value) => ({
      value,
      label: value[0].toUpperCase() + value.slice(1),
      count: counts?.[value],
    }));
  return (
    <div class={className} {...part('root')} data-state={value}>
      <div {...machine.getListProps()} {...part('list')} aria-label='Notifications'>
        {entries.map((entry) => (
          <button key={entry.value} {...machine.getTriggerProps(entry.value)} {...part('tab')}>
            {entry.label}
            {entry.count !== undefined && <span {...part('count')}>{entry.count}</span>}
            {value === entry.value && <span {...part('indicator')} />}
          </button>
        ))}
      </div>
      {entries.map((entry) => (
        <div key={entry.value} {...machine.getContentProps(entry.value)} {...part('panel')}>
          {value === entry.value && children}
        </div>
      ))}
    </div>
  );
}

/** Feed navigation never intercepts typing or commands inside child controls. */
export function notificationFeedKey(event: TargetedKeyboardEvent<HTMLElement>): void {
  const rows = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('article[data-scope="notification-item"]'),
  ];
  const index = rows.indexOf(event.target as HTMLElement);
  if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const delta = ['j', 'ArrowDown'].includes(event.key)
    ? 1
    : ['k', 'ArrowUp'].includes(event.key)
    ? -1
    : 0;
  if (delta) {
    event.preventDefault();
    rows[index + delta]?.focus();
  }
}

export interface NotificationMenuProps {
  readonly presets: readonly { label: string; select: () => void }[];
  readonly trigger: ComponentChildren;
  readonly custom: (close: () => void) => ComponentChildren;
  readonly class?: string;
}

/** Nested menu owns Escape before a containing popover or dialog. */
export function NotificationMenu(
  { presets, trigger, custom, class: className }: NotificationMenuProps,
): VNode {
  const [state, set] = useState<'closed' | 'presets' | 'custom'>('closed');
  const part = notificationParts('notification-snooze-menu');
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    set('closed');
    button.current?.focus();
  };
  useLayoutEffect(() => {
    if (state === 'closed') return;
    root.current?.querySelector<HTMLElement>('[role=menuitem],input')?.focus();
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) set('closed');
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [state]);
  return (
    <div
      {...part('root')}
      data-state={state}
      ref={root}
      class={className}
      onKeyDown={(e) => {
        if (state === 'closed') return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          dismiss();
        }
        if (
          state !== 'presets' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)
        ) return;
        e.preventDefault();
        const list = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')];
        const index = list.indexOf(e.target as HTMLElement);
        list[
          e.key === 'Home'
            ? 0
            : e.key === 'End'
            ? list.length - 1
            : (index + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
        ]?.focus();
      }}
    >
      <button
        {...part('trigger')}
        aria-label='Snooze'
        type='button'
        ref={button}
        aria-expanded={state !== 'closed' ? 'true' : 'false'}
        aria-haspopup='menu'
        onClick={() => set(state === 'closed' ? 'presets' : 'closed')}
      >
        {trigger}
      </button>
      {state === 'presets' && (
        <div {...part('content')} role='menu' aria-label='Snooze until'>
          {presets.map(({ label, select }) => (
            <button
              {...part('preset')}
              key={label}
              type='button'
              role='menuitem'
              tabIndex={-1}
              onClick={() => {
                dismiss();
                select();
              }}
            >
              {label}
            </button>
          ))}
          <button
            {...part('custom-trigger')}
            type='button'
            role='menuitem'
            tabIndex={-1}
            onClick={() => set('custom')}
          >
            Custom time…
          </button>
        </div>
      )}
      {state === 'custom' && <div {...part('custom-panel')}>{custom(dismiss)}</div>}
    </div>
  );
}
