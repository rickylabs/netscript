/**
 * Pages that only the docs app builds. The compiler has no output for them, so its checks let a link
 * to one of them pass. The link check of the finished app reads the page and its sections.
 */
export const APP_ROUTES: readonly string[] = ['/benchmarks/'];

/** Whether a link inside the docs, such as `/benchmarks/#web-ssr-f1`, leads to a page of the app. */
export function isAppRoute(href: string): boolean {
  return APP_ROUTES.includes(href.replace(/[?#].*/, ''));
}
