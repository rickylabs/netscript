import { expect, type Page, test } from '@playwright/test';

const OPEN = (page: Page, info: { project: { name: string } }) =>
  page.goto(`/?fixture=toast&scheme=${info.project.name.startsWith('dark') ? 'dark' : 'light'}`);

/** Live `animationend` listeners on toast wrappers and live timers, by delay. */
async function installProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const listeners = new Set<[EventTarget, unknown]>();
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (type === 'animationend') listeners.add([this, listener]);
      return add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
      if (type === 'animationend') {
        for (const entry of listeners) {
          if (entry[0] === this && entry[1] === listener) listeners.delete(entry);
        }
      }
      return remove.call(this, type, listener, options);
    };
    const timers = new Map<number, number>();
    const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
    globalThis.setTimeout = ((handler: () => void, delay = 0, ...rest: unknown[]) => {
      const id: number = set(() => {
        timers.delete(id);
        handler(...(rest as []));
      }, delay);
      timers.set(id, delay);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id?: number) => {
      if (id !== undefined) timers.delete(id);
      clear(id);
    }) as typeof clearTimeout;
    Object.assign(globalThis, {
      toastProbe: () => ({
        listeners: [...listeners].filter(([target]) =>
          target instanceof Element && target.classList.contains('ns-toast-wrapper')
        ).length,
        timers: [...timers.values()],
      }),
    });
  });
}

const probe = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as { toastProbe(): { listeners: number; timers: number[] } })
      .toastProbe()
  );

test('toast/second-dismiss-keeps-the-exit-fallback', async ({ page }, info) => {
  await page.clock.install();
  await OPEN(page, info);
  // Animations never run here, so only the exit fallback timer can end the toast.
  await page.addStyleTag({ content: '.ns-toast-wrapper { animation: none !important; }' });
  await page.getByRole('button', { name: 'Show toast', exact: true }).click();
  const toast = page.locator('.ns-toast-wrapper');
  const dismiss = page.getByRole('button', { name: 'Dismiss notification', exact: true });
  await expect(toast).toHaveCount(1);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await dismiss.dispatchEvent('click');
  await expect(toast).toHaveClass(/ns-toast-exit/);
  // The next frame runs the exit effect, which arms its fallback (0 ms computed + 50 ms).
  await page.clock.runFor(40);
  await expect(toast).toHaveCount(1);
  await dismiss.dispatchEvent('click');
  await page.clock.runFor(1000);
  await expect(toast).toHaveCount(0);
});

test('toast/unmount-mid-exit-releases-timer-and-listener', async ({ page }, info) => {
  await OPEN(page, info);
  // A long exit keeps the toast mid-exit; its fallback is 5,000 ms + 50 ms.
  await page.addStyleTag({
    content: '.ns-toast-wrapper.ns-toast-exit { animation: ns-toast-exit 5s linear forwards !important; }',
  });
  await page.getByRole('button', { name: 'Show toast', exact: true }).click();
  const toast = page.locator('.ns-toast-wrapper');
  await expect(toast).toHaveCount(1);
  await installProbe(page);
  await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await expect.poll(() => probe(page)).toEqual({ listeners: 1, timers: [5050] });
  await page.getByRole('button', { name: 'Unmount toast', exact: true }).click();
  await expect(toast).toHaveCount(0);
  expect(await probe(page)).toEqual({ listeners: 0, timers: [] });
});

const FOREIGN_ANIMATIONS = {
  'app animation on the wrapper': `
    @keyframes app-nudge { from { scale: 1; } to { scale: 1.01; } }
    .ns-toast-wrapper.ns-toast-exit {
      animation: ns-toast-exit 800ms linear forwards, app-nudge 30ms linear !important;
    }`,
  'same-named animation on a pseudo-element': `
    .ns-toast-wrapper.ns-toast-exit { animation: ns-toast-exit 800ms linear forwards !important; }
    .ns-toast-wrapper.ns-toast-exit::after {
      content: ''; animation: ns-toast-exit 30ms linear !important;
    }`,
  'child animation bubbling to the wrapper': `
    @keyframes app-nudge { from { scale: 1; } to { scale: 1.01; } }
    .ns-toast-wrapper.ns-toast-exit { animation: ns-toast-exit 800ms linear forwards !important; }
    .ns-toast-exit .ns-toast__symbol { animation: app-nudge 30ms linear; }`,
};

for (const [name, css] of Object.entries(FOREIGN_ANIMATIONS)) {
  test(`toast/ignores-${name.replaceAll(' ', '-')}`, async ({ page }, info) => {
    await OPEN(page, info);
    await page.addStyleTag({ content: css });
    await page.getByRole('button', { name: 'Show toast', exact: true }).click();
    const toast = page.locator('.ns-toast-wrapper');
    await expect(toast).toHaveCount(1);
    const foreignEnd = page.evaluate(() =>
      new Promise<string>((resolve) => {
        document.addEventListener('animationend', (event) => {
          if (event.animationName === 'app-nudge' || event.pseudoElement !== '') {
            resolve(`${event.animationName}${event.pseudoElement}`);
          }
        }, { capture: true });
      })
    );
    await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
    expect(await foreignEnd).toMatch(/^(app-nudge|ns-toast-exit::after)$/);
    // Give a stray hide two frames to render before checking the toast is still mid-exit.
    await page.evaluate(() =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
    expect(await toast.count()).toBe(1);
    await expect(toast).toHaveClass(/ns-toast-exit/);
    // The toast's own exit animation still ends it.
    await expect(toast).toHaveCount(0, { timeout: 3000 });
  });
}
