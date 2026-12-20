import { expect, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** The pseudo-classes that a case can hold, each with the elements that take them. */
const STATES = ['hover', 'hover active', 'focus focus-visible', 'focus-within'] as const;

const CONTROLS =
  ':is(.ns-btn, .ns-button-group, .ns-input, .ns-select, .ns-textarea, .ns-card, input, [role="tab"][data-target])';

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Opens the page, forces the states of its cases and waits for fonts and layers. */
export async function open(page: Page, scheme: string | null | undefined): Promise<void> {
  await page.route('http://theme.test/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') {
      return route.fulfill({ path: file('../test-results/theme.html') });
    }
    if (pathname === '/theme.css') {
      return route.fulfill({ path: file('../test-results/theme.css') });
    }
    if (pathname.startsWith('/fonts/')) {
      return route.fulfill({ path: file(`../../../docs/site/assets${pathname}`) });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('/');
  await page.evaluate((value) => {
    document.documentElement.dataset.scheme = value;
  }, scheme ?? 'light');
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  const { root } = await session.send('DOM.getDocument', { depth: -1 });
  for (const state of STATES) {
    const { nodeIds } = await session.send('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: `[data-force="${state}"] ${CONTROLS}, [data-target="${state}"]`,
    });
    expect(nodeIds.length, state).toBeGreaterThan(0);
    for (const nodeId of nodeIds) {
      await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: state.split(' ') });
    }
  }
  await page.locator('html[data-ready="true"]').waitFor();
}

export const family = (page: Page, id: string): Locator => page.locator(`[data-family="${id}"]`);

export const state = (page: Page, id: string, name: string): Locator =>
  family(page, id).locator(`[data-case="${name}"]`);

/** The computed styles of an element, or of one of its pseudo-elements. */
export const styles = <const TName extends string>(
  element: Locator,
  names: readonly TName[],
  pseudo?: '::before' | '::after',
): Promise<Record<TName, string>> =>
  element.first().evaluate(
    (node, { names, pseudo }) => {
      const style = getComputedStyle(node, pseudo);
      return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
    },
    { names, pseudo },
  ) as Promise<Record<TName, string>>;

/** The value of a CSS color as the browser reports it. */
export const color = (page: Page, value: string): Promise<string> =>
  page.evaluate((value) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = value;
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }, value);
