/**
 * @component Toast
 * @layer 2
 * @depends theme-seed, toast-support
 * @description Message that disappears after a few seconds, also after a redirect.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, HTMLAttributes, VNode } from 'preact';
import { Icon, type IconName } from '@netscript/fresh-ui/primitives';
import { stripToastFromUrl } from '../lib/toast.ts';
import type { RegistryToast, RegistryToastType } from '../lib/toast.ts';

interface ToastSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  type: RegistryToastType;
  children: ComponentChildren;
  class?: string;
}

/** Shared toast surface. The owning island controls its announcement and lifetime. */
export function ToastSurface(
  { type, children, class: className, ...props }: ToastSurfaceProps,
): VNode {
  return (
    <div {...props} class={className ? 'ns-toast ' + className : 'ns-toast'} data-type={type}>
      {children}
    </div>
  );
}

interface ToastIslandProps extends Partial<RegistryToast> {
  cleanUrl?: string;
  duration?: number;
}

const TOAST_ICONS: Record<RegistryToastType, IconName> = {
  success: 'circle-check',
  error: 'circle-alert',
  warning: 'alert-triangle',
  info: 'info',
};

const TOAST_LABELS: Record<RegistryToastType, string> = {
  success: 'Success',
  error: 'Error',
  warning: 'Warning',
  info: 'Notice',
};

/** The keyframes that end a toast; other animations on the wrapper, its pseudo-elements or its
 * children never hide it. */
const TOAST_EXIT_ANIMATION = 'ns-toast-exit';

/** Longest computed animation duration plus delay of an element, in milliseconds. */
function animationMilliseconds(element: Element): number {
  const style = globalThis.getComputedStyle(element);
  const times = (value: string): number[] =>
    value.split(',').map((entry) => {
      const time = Number.parseFloat(entry);
      if (!Number.isFinite(time)) return 0;
      return entry.trim().endsWith('ms') ? time : time * 1000;
    });
  const durations = times(style.animationDuration);
  const delays = times(style.animationDelay);
  return Math.max(0, ...durations.map((duration, index) => duration + (delays[index] ?? 0)));
}

/**
 * Renders a redirect-flash toast and cleans toast query params from the URL.
 * @param props Toast payload and timing overrides.
 * @returns A hydrated toast notification or `null` when inactive.
 */
export default function Toast(
  { message, title, type = 'info', duration = 4200, cleanUrl }: ToastIslandProps,
): VNode | null {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const exitTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const exitingRef = useRef(false);
  const urlCleanupTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const countdownStartedAtRef = useRef<number>(0);
  const remainingTimeRef = useRef<number>(duration);
  const [visible, setVisible] = useState(Boolean(message));
  const [exiting, setExiting] = useState(false);
  const [instanceKey, setInstanceKey] = useState('');
  const [paused, setPaused] = useState(false);

  // Countdown and URL timers only: the exit effect owns its own timer and listener.
  const cleanup = () => {
    if (exitTimeoutRef.current) {
      globalThis.clearTimeout(exitTimeoutRef.current);
    }

    if (urlCleanupTimeoutRef.current) {
      globalThis.clearTimeout(urlCleanupTimeoutRef.current);
    }
  };

  const normalizeBrowserUrl = () => {
    const targetUrl = cleanUrl ?? stripToastFromUrl(new URL(globalThis.location.href));
    let attempts = 0;

    const applyCleanUrl = () => {
      const currentUrl =
        `${globalThis.location.pathname}${globalThis.location.search}${globalThis.location.hash}`;

      if (currentUrl !== targetUrl) {
        globalThis.history.replaceState(globalThis.history.state, '', targetUrl);
      }

      attempts += 1;

      if (attempts < 10) {
        urlCleanupTimeoutRef.current = globalThis.setTimeout(applyCleanUrl, 50);
      }
    };

    applyCleanUrl();
  };

  // Idempotent: once the toast is exiting, further dismissals are no-ops.
  const dismiss = () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    cleanup();
    setExiting(true);
  };

  // The exit animation owns the timing (`--ns-motion-duration-exit`); hide when the wrapper's own
  // exit keyframes end. The fallback timer reads the computed duration for environments where
  // animations never run. This effect alone owns both and releases them on unmount.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!exiting || !wrapper) return;
    const hide = () => setVisible(false);
    const onAnimationEnd = (event: AnimationEvent) => {
      if (
        event.target === wrapper && event.animationName === TOAST_EXIT_ANIMATION &&
        !event.pseudoElement
      ) hide();
    };
    wrapper.addEventListener('animationend', onAnimationEnd);
    const fallback = globalThis.setTimeout(hide, animationMilliseconds(wrapper) + 50);
    return () => {
      wrapper.removeEventListener('animationend', onAnimationEnd);
      globalThis.clearTimeout(fallback);
    };
  }, [exiting]);

  const scheduleDismiss = (delay: number) => {
    if (delay <= 0) {
      dismiss();
      return;
    }

    countdownStartedAtRef.current = Date.now();
    exitTimeoutRef.current = globalThis.setTimeout(() => dismiss(), delay);
  };

  const pauseDismiss = () => {
    if (paused || exiting) {
      return;
    }

    if (exitTimeoutRef.current) {
      const elapsed = Date.now() - countdownStartedAtRef.current;
      remainingTimeRef.current = Math.max(remainingTimeRef.current - elapsed, 0);
      globalThis.clearTimeout(exitTimeoutRef.current);
      exitTimeoutRef.current = undefined;
    }

    setPaused(true);
  };

  const resumeDismiss = () => {
    if (!paused || exiting) {
      return;
    }

    setPaused(false);
    scheduleDismiss(remainingTimeRef.current);
  };

  useEffect(() => {
    if (!message) {
      cleanup();
      setVisible(false);
      return;
    }

    cleanup();
    exitingRef.current = false;
    setVisible(true);
    setExiting(false);
    setPaused(false);
    setInstanceKey(globalThis.crypto.randomUUID());
    remainingTimeRef.current = duration;
    normalizeBrowserUrl();
    scheduleDismiss(duration);

    return () => cleanup();
  }, [cleanUrl, duration, message, title, type]);

  if (!message || !visible) {
    return null;
  }

  return (
    <div
      key={instanceKey}
      ref={wrapperRef}
      class={`ns-toast-wrapper ${exiting ? 'ns-toast-exit' : 'ns-toast-enter'}`}
    >
      <ToastSurface
        type={type}
        data-part='root'
        data-scope='toast'
        data-state={exiting ? 'exiting' : 'rest'}
        onMouseEnter={pauseDismiss}
        onMouseLeave={resumeDismiss}
      >
        <div class='ns-toast__progress-track' data-part='progress-track' data-scope='toast'>
          <div
            class='ns-toast__progress-bar'
            data-part='progress-bar'
            data-scope='toast'
            style={{
              animation: `ns-toast-progress ${duration}ms linear forwards`,
              animationPlayState: paused ? 'paused' : 'running',
            }}
          />
        </div>

        <div class='ns-toast__panel' data-part='panel' data-scope='toast'>
          <div class='ns-toast__header' data-part='header' data-scope='toast'>
            <div class='ns-toast__title-row' data-part='title-row' data-scope='toast'>
              <div class='ns-toast__symbol' data-part='symbol' data-scope='toast'>
                <Icon name={TOAST_ICONS[type]} />
              </div>
              <div class='ns-toast__title-group' data-part='title-group' data-scope='toast'>
                <p class='ns-toast__eyebrow' data-part='eyebrow' data-scope='toast'>
                  {TOAST_LABELS[type]}
                </p>
                <p class='ns-toast__title' data-part='title' data-scope='toast'>
                  {title ?? TOAST_LABELS[type]}
                </p>
              </div>
            </div>

            <button
              type='button'
              aria-label='Dismiss notification'
              class='ns-toast__dismiss'
              data-part='dismiss'
              data-scope='toast'
              onClick={dismiss}
            >
              <Icon name='x' />
            </button>
          </div>

          <p class='ns-toast__message' data-part='message' data-scope='toast'>{message}</p>
        </div>
      </ToastSurface>
    </div>
  );
}
