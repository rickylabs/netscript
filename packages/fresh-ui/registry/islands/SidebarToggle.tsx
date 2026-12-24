import type { ButtonHTMLAttributes, VNode } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../lib/cn.ts';
import type { Renderable } from '../lib/public-types.ts';

/** Media query matching the `layouts.css` breakpoint where the sidebar becomes a drawer. */
const DEFAULT_MOBILE_QUERY = '(max-width: 1024px)';

const FOCUSABLE_SELECTOR = [
  'summary',
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Props for the registry sidebar toggle island.
 */
export interface SidebarToggleProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'children'> {
  class?: string;
  sidebarSelector?: string;
  backdropSelector?: string;
  /** Media query where the sidebar is an off-canvas drawer; keep it in sync with `layouts.css`. */
  mobileQuery?: string;
  openLabel?: string;
  closeLabel?: string;
  openIcon?: Renderable;
  closeIcon?: Renderable;
}

function matchesQuery(query: string): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia(query).matches;
}

/**
 * This page is in a frame, and the focus is not here. It can be in a field on the page around the
 * frame, and a call of `focus()` would take it from there. A page of its own has no such neighbor.
 */
function mayPageAroundHaveFocus(): boolean {
  return globalThis.self !== globalThis.top && !document.hasFocus();
}

function focusFirst(container: HTMLElement): void {
  const target = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
  if (target) {
    target.focus();
    return;
  }
  if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
  container.focus();
}

/**
 * Toggles the mobile dashboard sidebar and its backdrop state.
 *
 * Below the drawer breakpoint `layouts.css` hides the closed sidebar from first paint, before this
 * island hydrates; once hydrated the closed sidebar is also `inert`, so its off-screen links are
 * neither Tab stops nor exposed to assistive technology. Opening moves focus into the drawer;
 * Escape or the backdrop closes it, restores page scrolling and returns focus to this trigger.
 * Moving focus out of the drawer (including tabbing past its last link onto this trigger, which the
 * open drawer covers), following one of its links or widening past the breakpoint also closes it.
 * Unmounting the toggle returns the drawer and backdrop to their closed state.
 * @param props Button, selector, breakpoint, and icon overrides for the toggle.
 * @returns A hydrated sidebar toggle button.
 */
export default function SidebarToggle({
  class: className,
  sidebarSelector = '[data-sidebar]',
  backdropSelector = '[data-sidebar-backdrop]',
  mobileQuery = DEFAULT_MOBILE_QUERY,
  openLabel = 'Open sidebar',
  closeLabel = 'Close sidebar',
  openIcon,
  closeIcon,
  ...props
}: SidebarToggleProps): VNode {
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(() => matchesQuery(mobileQuery));
  const triggerRef = useRef<HTMLButtonElement>(null);
  const toggle = useCallback(() => setOpen((prev) => !prev), []);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (typeof globalThis.matchMedia !== 'function') return;
    const query = globalThis.matchMedia(mobileQuery);
    const sidebar = document.querySelector<HTMLElement>(sidebarSelector);
    // Narrowing hides the closed drawer (`layouts.css`), and the browser may drop focus from it to
    // <body> before this media query change arrives. Remember a sidebar element that lost focus to
    // nowhere because it became hidden, so the trigger can take focus instead.
    let stranded = false;
    const handleSidebarFocusOut = (event: FocusEvent) => {
      stranded = event.relatedTarget === null && event.target instanceof Element &&
        getComputedStyle(event.target).visibility === 'hidden';
    };
    const sync = () => {
      const focus = document.activeElement;
      const lost = focus === null || focus === document.body;
      const hidden = sidebar?.contains(focus) || (stranded && lost);
      if (query.matches && hidden && !mayPageAroundHaveFocus()) triggerRef.current?.focus();
      stranded = false;
      setMobile(query.matches);
      // The desktop layout ignores the drawer state; never carry an open drawer across.
      if (!query.matches) setOpen(false);
    };
    sync();
    query.addEventListener('change', sync);
    sidebar?.addEventListener('focusout', handleSidebarFocusOut);
    return () => {
      query.removeEventListener('change', sync);
      sidebar?.removeEventListener('focusout', handleSidebarFocusOut);
    };
  }, [mobileQuery, sidebarSelector]);

  useEffect(() => {
    const sidebar = document.querySelector<HTMLElement>(sidebarSelector);
    const backdrop = document.querySelector<HTMLElement>(backdropSelector);
    const drawerOpen = open && mobile;

    sidebar?.setAttribute('data-state', drawerOpen ? 'open' : 'rest');
    backdrop?.setAttribute('data-state', drawerOpen ? 'open' : 'rest');
    // Narrowing into the drawer layout must not strand focus inside the now-hidden sidebar.
    if (mobile && !open && sidebar?.contains(document.activeElement) && !mayPageAroundHaveFocus()) {
      triggerRef.current?.focus();
    }
    sidebar?.toggleAttribute('inert', mobile && !open);

    if (!drawerOpen) return;

    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = 'hidden';

    // Move focus to the visible trigger before the drawer becomes inert again.
    const closeToTrigger = () => {
      triggerRef.current?.focus();
      setOpen(false);
    };
    // Tab moves focus as its default action, after keydown: remember it for the next focusin.
    let tabbing = false;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') tabbing = true;
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeToTrigger();
    };
    const handlePointerDown = () => {
      tabbing = false;
    };
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      const viaTab = tabbing;
      tabbing = false;
      if (!(target instanceof Node) || sidebar?.contains(target)) return;
      // A pointer press on the trigger focuses it before its click toggles the drawer, so keep the
      // drawer open for that click. Tabbing onto the trigger lands on a control the open drawer
      // covers: close the drawer so the focused trigger is visible again.
      if (!viaTab && triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleSidebarClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) closeToTrigger();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn);
    backdrop?.addEventListener('click', closeToTrigger);
    sidebar?.addEventListener('click', handleSidebarClick);
    if (sidebar && !sidebar.contains(document.activeElement)) focusFirst(sidebar);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('focusin', handleFocusIn);
      backdrop?.removeEventListener('click', closeToTrigger);
      sidebar?.removeEventListener('click', handleSidebarClick);
      body.style.overflow = previousOverflow;
    };
  }, [backdropSelector, mobile, open, sidebarSelector]);

  // Unmounting (a route or partial swap that drops this island while the shell stays) must not
  // strand an open drawer or backdrop with no trigger left to close them. Return both to the
  // closed server-rendered state: `layouts.css` keeps a closed mobile drawer hidden, and dropping
  // the island-owned `inert` keeps a later desktop layout navigable.
  useEffect(() => () => {
    const sidebar = document.querySelector<HTMLElement>(sidebarSelector);
    const backdrop = document.querySelector<HTMLElement>(backdropSelector);
    sidebar?.setAttribute('data-state', 'rest');
    backdrop?.setAttribute('data-state', 'rest');
    sidebar?.removeAttribute('inert');
  }, [backdropSelector, sidebarSelector]);

  useEffect(() => {
    globalThis.addEventListener('popstate', close);
    return () => globalThis.removeEventListener('popstate', close);
  }, [close]);

  return (
    <button
      {...props}
      ref={triggerRef}
      type='button'
      class={cn('ns-dashboard__mobile-trigger ns-btn', className)}
      data-variant='ghost'
      data-size='sm'
      data-icon='true'
      data-part='root'
      data-scope='sidebar-toggle'
      data-open={open ? 'true' : 'false'}
      data-state='rest'
      aria-label={open ? closeLabel : openLabel}
      aria-expanded={open}
      onClick={toggle}
    >
      <span
        aria-hidden='true'
        style={{ display: 'inline-flex', fontSize: '1.1rem', lineHeight: 1 }}
      >
        {open ? closeIcon ?? <Icon name='x' /> : openIcon ?? <Icon name='menu' />}
      </span>
    </button>
  );
}
