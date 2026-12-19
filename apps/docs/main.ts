/** The server of the documentation. It runs during the build only; the site is static files. */
import { defineFreshApp } from '@netscript/fresh/server';
import { site } from './site.ts';

export const app: ReturnType<typeof defineFreshApp> = defineFreshApp({
  name: 'docs',
  serverCache: false,
  telemetry: false,
  fsRoutes: new URL(site.baseUrl).pathname.replace(/\/$/, ''),
});
