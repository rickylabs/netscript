/** Shared copied menu content; the public ActionMenu runtime owns native popovers and traversal. */
import type { VNode } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ActionMenu } from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import {
  followSubmenu,
  holdMenu,
  layoutSubmenus,
  letGo,
  releaseMenu,
  type SubmenuLayout,
} from '../../lib/nested-menu.ts';

interface MenuEntryBase {
  id: string;
  label: string;
  disabled?: boolean;
  shortcut?: string;
}
/** Choice state and application actions always stay with the caller. */
export type MenuEntry =
  | (MenuEntryBase & { kind?: 'action'; intent?: 'default' | 'destructive'; onSelect?: () => void })
  | (MenuEntryBase & {
    kind: 'checkbox' | 'radio';
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
  })
  | (MenuEntryBase & { kind: 'submenu'; items: readonly MenuEntry[] })
  | { id: string; kind: 'separator' }
  | { id: string; kind: 'label'; label: string };

/** Leaf actions close the whole menu family; choices remain open for further adjustments. */
export function MenuItems(
  { items, onClose }: { items: readonly MenuEntry[]; onClose: () => void },
): VNode {
  const submenus = useSubmenus(items.filter(({ kind }) => kind === 'submenu').map(({ id }) => id));
  return (
    <>
      {items.map((item) =>
        item.kind === 'separator'
          ? <ActionMenu.Separator key={item.id} />
          : item.kind === 'label'
          ? <div key={item.id} class='ns-menu-items__label'>{item.label}</div>
          : item.kind === 'submenu'
          ? <Submenu key={item.id} item={item} submenus={submenus} onClose={onClose} />
          : (
            <ActionMenu.Item
              key={item.id}
              class='ns-menu-items__item'
              aria-label={item.label}
              disabled={item.disabled}
              role={item.kind === 'checkbox'
                ? 'menuitemcheckbox'
                : item.kind === 'radio'
                ? 'menuitemradio'
                : 'menuitem'}
              aria-checked={item.kind === 'checkbox' || item.kind === 'radio'
                ? item.checked
                : undefined}
              intent={item.kind === 'action' || item.kind === undefined ? item.intent : undefined}
              closeOnSelect={false}
              onPointerEnter={(event) => submenus.rest(null, event)}
              onClick={() => {
                if (item.kind === 'checkbox' || item.kind === 'radio') {
                  item.onCheckedChange(
                    item.kind === 'radio' || !item.checked,
                  );
                } else {
                  if ('onSelect' in item) item.onSelect?.();
                  onClose();
                }
              }}
            >
              <span class='ns-menu-items__mark' aria-hidden='true'>
                {item.kind === 'checkbox' && item.checked
                  ? <Icon name='check' />
                  : item.kind === 'radio' && item.checked
                  ? <span class='ns-menu-items__dot' />
                  : null}
              </span>
              <span>{item.label}</span>
              {item.shortcut && <kbd>{item.shortcut}</kbd>}
            </ActionMenu.Item>
          )
      )}
    </>
  );
}

/** How far the submenu below a row is. It stays in the menu until it has closed. */
interface Stage {
  readonly shown: string | null;
  readonly grown: boolean;
  /** The first level is dark, also while one submenu makes room for the next. */
  readonly dark: boolean;
}

const EMPTY: Stage = { shown: null, grown: false, dark: false };

interface Submenus extends SubmenuLayout, Stage {
  /** Any row with a submenu, to find the menu that it stands in. */
  readonly host: { current: Element | null };
  readonly open: string | null;
  /** The open submenu has the focus. One that opened under a mouse does not take it. */
  readonly entered: boolean;
  readonly ask: (id: string | null, enter?: boolean) => void;
  readonly rest: (id: string | null, event: Event) => void;
}

/** One submenu of a menu is open at a time. */
function useSubmenus(ids: readonly string[]): Submenus {
  const host = useRef<Element | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const visible = useRef(false), used = useRef(false);
  const reopen = useRef<{ id: string; enter: boolean } | null>(null);
  const [layout, setLayout] = useState<SubmenuLayout>({
    place: 'right-start',
    flush: false,
    lengths: {},
  });
  const [open, setOpen] = useState<string | null>(null), [entered, setEntered] = useState(true);
  const [stage, setStage] = useState(EMPTY);
  const now = useRef({ layout, open, entered });
  now.current = { layout, open, entered };
  // An app can take a row away while its submenu is open.
  const some = ids.length > 0, gone = open !== null && !ids.includes(open);
  const menuOf = () => host.current?.closest<HTMLElement>('[role="menu"]');

  const measure = (menu: HTMLElement) => {
    // The menu can still be on its way in. Measure it at its place.
    menu.style.animation = 'none';
    setLayout(layoutSubmenus(menu));
    menu.style.animation = '';
  };
  const ask = (id: string | null, enter = true) => {
    clearTimeout(timer.current);
    const menu = menuOf();
    // A key can come before the first look at the open menu.
    if (menu && id !== null && !visible.current) measure(menu);
    // The focus goes back to the row before its submenu goes away.
    for (const row of menu?.querySelectorAll(':scope > .ns-menu-items__submenu') ?? []) {
      if (row.contains(document.activeElement)) row.querySelector('button')?.focus();
    }
    setEntered(enter);
    setOpen(id);
  };
  const rest = (id: string | null, event: Event) => {
    const row = event.currentTarget;
    if (!(event instanceof PointerEvent && row instanceof HTMLElement)) return;
    if (event.pointerType !== 'mouse') return;
    // A row also comes to a mouse that rests, when the menu moves. Only a mouse that moves counts.
    row.onpointermove = () => {
      row.onpointermove = null;
      clearTimeout(timer.current);
      const { layout, open } = now.current;
      if (layout.place === 'below' || id === open) return;
      // Other rows can lie on the way to the open submenu.
      timer.current = setTimeout(() => ask(id, false), open === null ? 90 : 220);
    };
  };

  useLayoutEffect(() => {
    const menu = menuOf();
    if (!some || !menu) return;
    const reset = () => {
      clearTimeout(timer.current);
      setOpen(null);
      setStage(EMPTY);
    };
    const sizes = new ResizeObserver(() => {
      if (visible.current === menu.offsetWidth > 0) return;
      visible.current = !visible.current;
      if (visible.current) measure(menu);
      else reset();
    });
    const resize = () => {
      if (!visible.current) return;
      const next = layoutSubmenus(menu);
      if (next.place === now.current.layout.place) return releaseMenu(menu);
      const { open, entered } = now.current;
      reopen.current = open === null ? null : { id: open, enter: entered };
      ask(null);
      setStage(EMPTY);
      setLayout(next);
    };
    sizes.observe(menu);
    addEventListener('resize', resize);
    return () => {
      reset();
      visible.current = false;
      sizes.disconnect();
      removeEventListener('resize', resize);
      // The menu can stay without a row that has a submenu, or become a part of the outer menu.
      letGo(menu);
    };
  }, [some]);

  useLayoutEffect(() => {
    if (reopen.current) ask(reopen.current.id, reopen.current.enter);
    reopen.current = null;
  }, [layout]);

  useLayoutEffect(() => {
    const menu = menuOf(), dark = open !== null;
    if (!menu) return;
    if (gone) {
      setOpen(null);
      return setStage(EMPTY);
    }
    if (stage.shown === null && used.current) {
      used.current = false;
      releaseMenu(menu);
    }
    if (layout.place !== 'below') return;
    if (stage.shown === open) {
      if (!dark) return;
      if (stage.grown) return followSubmenu(menu);
      used.current = true;
      holdMenu(menu);
      return setStage({ shown: open, grown: true, dark });
    }
    if (stage.shown === null) return setStage({ ...EMPTY, shown: open });
    if (stage.grown || stage.dark !== dark) {
      return setStage({ shown: stage.shown, grown: false, dark });
    }
    // The theme decides how long it takes, and whether it moves at all.
    let current = true;
    const slot = menu.querySelector(':scope > [data-shown] > .ns-menu-items__slot');
    Promise.allSettled(
      (slot?.getAnimations?.({ subtree: true }) ?? []).map(({ finished }) => finished),
    ).then(() => {
      if (current) setStage({ shown: open, grown: false, dark });
    });
    return () => {
      current = false;
    };
  }, [layout, open, stage, gone]);

  return { ...layout, ...stage, host, open, entered, ask, rest };
}

/** A submenu keeps Escape/return at its own level instead of dismissing its ancestors. */
function Submenu(
  { item, submenus, onClose }: {
    item: MenuEntryBase & { kind: 'submenu'; items: readonly MenuEntry[] };
    submenus: Submenus;
    onClose: () => void;
  },
): VNode {
  const id = useId(), { ask, place } = submenus;
  const open = submenus.open === item.id;
  const below = place === 'below', shown = below && submenus.shown === item.id;
  return (
    <span
      ref={(element) => {
        if (element) submenus.host.current = element;
      }}
      class='ns-menu-items__submenu'
      data-place={below ? 'below' : 'beside'}
      data-shown={shown || undefined}
      data-open={shown && submenus.grown || undefined}
      data-dark={shown && submenus.dark || undefined}
      data-flush={submenus.flush || undefined}
      style={submenus.lengths}
      onPointerEnter={(event) => submenus.rest(item.id, event)}
    >
      <ActionMenu.Root
        open={open}
        onOpenChange={(next) => {
          if (next || open) ask(next ? item.id : null);
        }}
        placement={below ? 'none' : place}
        closeOnEscape={false}
        closeOnInteractOutside={false}
      >
        <ActionMenu.Trigger
          id={id}
          class='ns-menu-items__item'
          role='menuitem'
          data-part='item'
          disabled={item.disabled}
          tabIndex={-1}
          onClick={(event) => {
            if (!open || below) return;
            // A mouse opened it by resting on the row, so a click does not close it again.
            const mouse = event instanceof PointerEvent && event.pointerType === 'mouse';
            if (!mouse && submenus.entered) return;
            event.preventDefault();
            if (!mouse) ask(item.id);
          }}
          onKeyDown={(event) => {
            if (
              !(event instanceof KeyboardEvent) || !(event.currentTarget instanceof HTMLElement)
            ) return;
            const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
            if (event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
              event.preventDefault();
              event.stopPropagation();
              ask(item.id);
            }
          }}
        >
          <span class='ns-menu-items__mark' aria-hidden='true' />
          <span>{item.label}</span>
          <span class='ns-menu-items__next' aria-hidden='true'>
            <Icon name='chevron-right' />
          </span>
        </ActionMenu.Trigger>
        {shown && ['above', 'below'].map((side) => (
          <span
            key={side}
            class='ns-menu-items__content ns-menu-items__part'
            data-scope='menu-items'
            data-part='content'
            data-side={side}
            aria-hidden='true'
          />
        ))}
        <span class='ns-menu-items__slot'>
          <ActionMenu.Content
            aria-label={item.label}
            aria-labelledby={id}
            aria-describedby=''
            class='ns-menu-items__content'
            inFlow={below}
            hidden={below && !shown}
            initialFocus={submenus.entered && (!below || shown) ? 'first' : 'none'}
            onKeyDown={(event) => {
              if (!(event.currentTarget instanceof HTMLElement)) return;
              const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
              if (event.key === 'Escape' || event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
                event.preventDefault();
                event.stopPropagation();
                ask(null);
              }
            }}
          >
            <MenuItems
              // The submenus in it start again when this one moves to another place.
              key={place}
              items={item.items}
              onClose={() => {
                ask(null);
                onClose();
              }}
            />
          </ActionMenu.Content>
        </span>
      </ActionMenu.Root>
    </span>
  );
}
