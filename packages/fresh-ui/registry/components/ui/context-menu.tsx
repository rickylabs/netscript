/**
 * @component ContextMenu
 * @layer 2
 * @depends theme-seed floating-styles menu-items
 * @description Menu at the pointer after a right click, also opened by keyboard.
 */
import type { ComponentChildren, HTMLAttributes, VNode } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ActionMenu } from '@netscript/fresh-ui/interactive';
import { cn } from '../../lib/cn.ts';
import { type MenuEntry, MenuItems } from './menu-items.tsx';

export interface ContextMenuProps extends Omit<HTMLAttributes<HTMLDivElement>, 'class'> {
  label: string;
  items: readonly MenuEntry[];
  children: ComponentChildren;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  class?: string;
}

/** Shift+F10/ContextMenu are native invocation keys; ordinary editing keys keep their behavior. */
export function ContextMenu(
  {
    label,
    items,
    children,
    open,
    defaultOpen = false,
    onOpenChange,
    disabled = false,
    class: className,
    ...props
  }: ContextMenuProps,
): VNode {
  const [local, setLocal] = useState(defaultOpen),
    [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLDivElement>(null), id = useId();
  /** The last pointer that was pressed on the area. */
  const pressed = useRef(0);
  const unavailable = disabled || items.length === 0, isOpen = !unavailable && (open ?? local);
  const change = (next: boolean) => {
    if (next === isOpen) return;
    if (open === undefined) setLocal(next);
    onOpenChange?.(next);
  };
  const close = () => {
    change(false);
    trigger.current?.focus();
  };
  const invoke = (x: number, y: number) => {
    if (unavailable) return;
    setPoint({ x, y });
    change(true);
  };
  // The menu stays at the pointer and in the window, also while a submenu grows in it.
  useLayoutEffect(() => {
    const content = root.current?.querySelector<HTMLElement>(
      '[data-scope="context-menu"][data-part="content"]',
    );
    if (!isOpen || !content) return;
    const stay = () => {
      const area = trigger.current?.getBoundingClientRect();
      const x = Math.min(point?.x ?? area?.left ?? 0, innerWidth - content.offsetWidth);
      const y = Math.min(point?.y ?? area?.bottom ?? 0, innerHeight - content.offsetHeight);
      content.style.setProperty(
        '--ns-floating-fallback-inset',
        `${Math.max(0, y)}px auto auto ${Math.max(0, x)}px`,
      );
    };
    stay();
    // A right click or a long press can open the menu before the release. The menu takes the
    // release, because the browser closes a menu when a pointer is released beside it.
    try {
      content.setPointerCapture(pressed.current);
    } catch {
      // The finger is up already, or the keyboard opened the menu.
    }
    const sizes = new ResizeObserver(stay);
    sizes.observe(content, { box: 'border-box' });
    addEventListener('resize', stay);
    return () => {
      sizes.disconnect();
      removeEventListener('resize', stay);
    };
  }, [isOpen, point]);
  return (
    <div
      {...props}
      ref={root}
      class={cn('ns-context-menu', className)}
      data-scope='context-menu'
      data-part='root'
      data-open={String(isOpen)}
      onContextMenu={(event) => {
        props.onContextMenu?.(event);
        if (
          event.defaultPrevented || !(event.target instanceof Node) ||
          !trigger.current?.contains(event.target)
        ) return;
        if (unavailable) return;
        event.preventDefault();
        invoke(event.clientX, event.clientY);
      }}
      onFocusOut={(event) => {
        props.onFocusOut?.(event);
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) change(false);
      }}
    >
      <div
        ref={trigger}
        class='ns-context-menu__trigger'
        role='group'
        aria-label={label}
        aria-haspopup='menu'
        aria-controls={id}
        aria-keyshortcuts='Shift+F10'
        aria-disabled={unavailable || undefined}
        tabIndex={unavailable ? -1 : 0}
        data-scope='context-menu'
        data-part='trigger'
        onPointerDown={(event) => {
          pressed.current = event.pointerId;
          // Like a press anywhere else beside the menu. A second right click opens it again.
          change(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            if (unavailable) return;
            event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            invoke(bounds.left, bounds.bottom);
          } else if (isOpen && event.key === 'Escape') {
            event.preventDefault();
            close();
          }
        }}
      >
        {children}
      </div>
      <ActionMenu.Root
        id={id}
        open={isOpen}
        onOpenChange={change}
        placement='none'
        closeOnEscape={false}
        closeOnInteractOutside={false}
      >
        <ActionMenu.Content
          class='ns-menu-items__content ns-context-menu__content'
          data-scope='context-menu'
          data-part='content'
          aria-label={label}
          aria-labelledby=''
          aria-describedby=''
          onKeyDown={(event) => {
            if (
              !(event.target instanceof Element) ||
              event.target.closest('[role="menu"]') !== event.currentTarget
            ) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (event.key === 'Tab') close();
          }}
        >
          <MenuItems items={items} onClose={close} />
        </ActionMenu.Content>
      </ActionMenu.Root>
    </div>
  );
}
