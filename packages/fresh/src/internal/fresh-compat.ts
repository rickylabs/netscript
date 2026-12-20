// Shared by browser islands and SSR. Keep App, middleware and build dependencies
// on the server side so importing QueryIsland stays safe in a browser.
export { Head, IS_BROWSER, Partial } from '@netscript/fresh-runtime/runtime';
