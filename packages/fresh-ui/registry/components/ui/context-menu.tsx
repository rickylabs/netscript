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
  /** The pointer of the press that asked for the menu, until the menu opens or the press ends. */
  const pressed = useRef(-1);
  /** How often an open menu has started again. */
  const rounds = useRef(0), round = rounds.current;
  const unavailable = disabled || items.length === 0, isOpen = !unavailable && (open ?? local);
  const change = (next: boolean) => {
    if (next === isOpen) return;
    if (open === undefined) setLocal(next);
    onOpenChange?.(next);
  };
  // Part of the area can be outside the window, and the page stays where it is.
  const focusArea = () => trigger.current?.focus({ preventScroll: true });
  const close = () => {
    change(false);
    focusArea();
  };
  const menu = () =>
    root.current?.querySelector<HTMLElement>('[data-scope="context-menu"][data-part="content"]');
  const invoke = (x: number, y: number, pointer = -1) => {
    if (unavailable) return;
    pressed.current = pointer;
    setPoint({ x, y });
    if (isOpen) {
      // An open menu starts again at the new place. The focus leaves its row before the row goes.
      focusArea();
      rounds.current++;
    }
    change(true);
  };
  // The menu stays at the pointer and in the window, also while a submenu grows in it.
  useLayoutEffect(() => {
    const content = menu();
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
    // On most systems the menu opens while the pointer is still down. The browser closes a menu when
    // a pointer goes up beside it, so the menu takes the release of the press that opened it.
    const pointer = pressed.current;
    pressed.current = -1;
    try {
      content.setPointerCapture(pointer);
    } catch {
      // The keyboard opened it, or the finger is up already.
    }
    const sizes = new ResizeObserver(stay);
    sizes.observe(content, { box: 'border-box' });
    addEventListener('resize', stay);
    return () => {
      if (content.hasPointerCapture(pointer)) content.releasePointerCapture(pointer);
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
        // On Windows, a mouse is up again before the event.
        const down = event instanceof PointerEvent &&
          (event.pointerType !== 'mouse' || event.buttons > 0);
        // An app can open the menu later, or not at all.
        if (down) {
          addEventListener('pointerup', () => pressed.current = -1, { capture: true, once: true });
        }
        invoke(event.clientX, event.clientY, down ? event.pointerId : -1);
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
        key={round}
        id={id}
        open={isOpen}
        onOpenChange={(next) => {
          // A menu that has started again still reports, late, that the old one is closed.
          if (round === rounds.current) change(next);
        }}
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
