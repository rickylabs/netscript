/**
 * @component ContextMenu
 * @layer 2
 * @depends theme-seed floating-styles menu-items
 * @description Menu at the pointer after a right click, also opened by keyboard.
 */
import type { ComponentChildren, HTMLAttributes, VNode } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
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

/** Safari on iOS answers a long press with a callout of its own, and sends no `contextmenu` event. */
const hasCallout = () => CSS.supports('-webkit-touch-callout', 'none');
/** A field has a long press of its own, to paste for example, and a slider or a handle keeps the
 * finger. Such a part switches off the gestures of the browser. */
const keepsFinger = (part: Element | null, area: Element | null): boolean =>
  part !== null && part !== area &&
  (part.matches('input, textarea') || (part as HTMLElement).isContentEditable ||
    getComputedStyle(part).touchAction === 'none' || keepsFinger(part.parentElement, area));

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
  /** The pointer that asks for the menu. The next render uses it up. */
  const pressed = useRef(-1);
  /** How often an open menu has started again. */
  const rounds = useRef(0), round = rounds.current;
  /** The finger that waits for the menu on iOS: where it went down, where it is, and whether its
   * press has opened one. */
  const finger = useRef({ id: -1, x: 0, y: 0, at: { clientX: 0, clientY: 0 }, done: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const letGo = () => clearTimeout(timer.current);
  const lift = ({ pointerId }: PointerEvent) => {
    if (pointerId === finger.current.id) letGo();
  };
  useEffect(() => letGo, []);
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
  // By its id, because an area inside this one has a menu too.
  const menu = () => root.current?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  const invoke = (x: number, y: number) => {
    if (unavailable) return;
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
    const content = menu(), pointer = pressed.current;
    pressed.current = -1;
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
    try {
      content.setPointerCapture(pointer);
    } catch {
      // No pointer opened it, or the finger is up already.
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
        // One press asks once, also where one area is inside another.
        letGo();
        props.onContextMenu?.(event);
        if (
          event.defaultPrevented || !(event.target instanceof Node) ||
          !trigger.current?.contains(event.target)
        ) return;
        if (unavailable) return;
        event.preventDefault();
        // On Windows, the right button is up again, and another one can still drag. On a Mac, Control
        // makes the left button a right click.
        const drags = (event.buttons & 2) === 0 && !event.ctrlKey;
        if (event instanceof PointerEvent && !(event.pointerType === 'mouse' && drags)) {
          pressed.current = event.pointerId;
        }
        // Safari sends the release of a finger that rests to what is under it, not to the menu that
        // holds it. So the menu opens around the finger, also with a round corner.
        const around = event instanceof PointerEvent && event.pointerType !== 'mouse' &&
          hasCallout();
        invoke(event.clientX - (around ? 12 : 0), event.clientY - (around ? 12 : 0));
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
        onPointerDownCapture={(
          { target, isPrimary, pointerId, pointerType, clientX, clientY },
        ) => {
          letGo();
          if (pointerType === 'mouse' || !isPrimary) return;
          const x = clientX, y = clientY, part = target as Element;
          finger.current = { id: pointerId, x, y, at: { clientX, clientY }, done: false };
          if (unavailable || !hasCallout() || keepsFinger(part, trigger.current)) return;
          // A finger belongs to what it touched first, until something takes it over. Safari would
          // still send its release here, and close the menu that has opened under it.
          if (part.hasPointerCapture(pointerId)) part.releasePointerCapture(pointerId);
          timer.current = setTimeout(() => {
            // The same event as in every other browser, so the app hears it and can refuse it.
            finger.current.done = !part.dispatchEvent(
              new PointerEvent('contextmenu', {
                ...finger.current.at,
                bubbles: true,
                cancelable: true,
                composed: true,
                pointerId,
                pointerType,
              }),
            );
          }, 500);
        }}
        onPointerMoveCapture={({ pointerId, clientX, clientY }) => {
          const { id, x, y } = finger.current;
          if (pointerId !== id) return;
          if (Math.hypot(clientX - x, clientY - y) > 10) letGo();
          else finger.current.at = { clientX, clientY };
        }}
        onPointerLeave={lift}
        onPointerUpCapture={lift}
        onPointerCancelCapture={lift}
        onTouchEndCapture={(event) => {
          if (!finger.current.done) return;
          // The press has done its work, so no click follows it.
          event.preventDefault();
          finger.current.done = event.touches.length > 0;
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
