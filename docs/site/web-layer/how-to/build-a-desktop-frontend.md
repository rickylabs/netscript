---
layout: layouts/base.vto
title: Build a desktop frontend
description: One Fresh frontend that runs in the browser and gains native window chrome, tray menus, dialogs, notifications, and typed RPC under Deno Desktop.
templateEngine: [vento, md]
order: 102
oldUrl: /how-to/build-a-desktop-frontend/
---

# Build a desktop frontend

One Fresh frontend runs in a browser, under Aspire or inside Deno Desktop. The desktop host adds
native window chrome, tray menus, dialogs, notifications, typed RPC and update prompts.

The route tree stays a Fresh 3 application. Window creation and policy belong to the native host.
`@netscript/fresh/desktop` binds the existing oRPC router, `@netscript/sdk/desktop` creates the typed
webview client, and copied `@netscript/fresh-ui` components render the controls. These layers do not exit the process, start an updater or invent
browser fallbacks.

{{ comp callout { type: "note", title: "Browser and Aspire are first-class modes" } }} The desktop
lifecycle and the <code>DesktopOnly</code> island return inert results when the native capability is
absent, so server rendering never opens a dialog, requests notification permission, or calls a
window global. {{ /comp }}

## 1. Install the desktop UI collection

From the workspace root, copy the app-owned desktop controls into the dashboard:

```bash
netscript ui:add desktop --app my-app-web
```

The collection installs tray/menu, dialog, notification, window-chrome, update-prompt, and
`DesktopOnly` sources with their token-driven CSS. Import these copied components from your app
barrel, not from the registry package.

## 2. Bind your existing router in the native host

Create the Deno Desktop window, then bind the same oRPC router and context you use for other
transports. The adapter accepts a narrow window shape and returns `bound | disabled`, so cleanup is
unconditional:

```ts
import { bindDesktopRpcWindow } from '@netscript/fresh/desktop';
import { appRouter } from './rpc/router.ts';

const window = new Deno.BrowserWindow({ title: 'NetScript Studio' });
const rpc = bindDesktopRpcWindow({
  window,
  router: appRouter,
  context: { windowId: 'main' },
});

window.addEventListener('close', () => void rpc.close());
```

Keep window creation, exit-on-last-window, updater scheduling, and application shutdown in this
composition root. Reusable UI must not decide those policies.

### Host the built Fresh app on loopback

Enable `fetchEntry: true` under `unifiedRuntime` in `vite.config.ts` so the `deno-server` build
writes `.output/server/fetch.mjs` alongside `.output/server/index.mjs`. The host binds
`127.0.0.1:0`, probes readiness before opening the window, opens a start URL whose token works once
and redirects directly to `/` with an `HttpOnly` cookie covering subresources (`/assets/*`,
islands, APIs, and WebSockets), and closes on the window `close` event and process signals:

```ts no-check: imports build output ./.output/server/fetch.mjs
import { timingSafeEqual } from 'node:crypto';
import { bindDesktopRpcWindow } from '@netscript/fresh/desktop';
import app from './.output/server/fetch.mjs';
import { appRouter } from './rpc/router.ts';

function equalSecret(actual: string | null, expected: string): boolean {
  if (!actual) return false;
  const a = new TextEncoder().encode(actual);
  const b = new TextEncoder().encode(expected);
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

const sessionCookie = '__desktop_session';
let bootstrapToken: string | null = crypto.randomUUID();
const activeSession = {
  token: crypto.randomUUID(),
  expiresAt: Date.now() + 12 * 60 * 60 * 1000,
};

const listening = Promise.withResolvers<string>();
const server = Deno.serve(
  {
    hostname: '127.0.0.1',
    port: 0,
    onListen({ hostname, port }) {
      listening.resolve(`http://${hostname}:${port}`);
    },
  },
  (req, info) => {
    const url = new URL(req.url);
    if (url.pathname === '/__desktop/session' && req.method === 'GET') {
      const candidate = url.searchParams.get('token');
      if (!bootstrapToken || !equalSecret(candidate, bootstrapToken)) {
        return new Response('Unauthorized', { status: 401 });
      }
      bootstrapToken = null;
      return new Response(null, {
        status: 303,
        headers: {
          location: '/',
          'cache-control': 'no-store',
          'set-cookie': `${sessionCookie}=${activeSession.token}; Path=/; HttpOnly; SameSite=Strict`,
        },
      });
    }
    const token = readCookie(req.headers.get('cookie'), sessionCookie);
    if (Date.now() >= activeSession.expiresAt || !equalSecret(token, activeSession.token)) {
      return new Response('Unauthorized', { status: 401 });
    }
    return app.fetch(req, info);
  },
);

// Wait for the loopback socket and warm up the lazy Nitro app before showing the window.
const origin = await listening.promise;
const probe = await fetch(`${origin}/`, {
  headers: { cookie: `${sessionCookie}=${activeSession.token}` },
});
await probe.body?.cancel();
if (!probe.ok) {
  await server.shutdown();
  await app.close();
  throw new Error(`Desktop frontend failed readiness check (${probe.status})`);
}

const window = new Deno.BrowserWindow({ title: 'NetScript Studio' });
const rpc = bindDesktopRpcWindow({
  window,
  router: appRouter,
  context: { windowId: 'main' },
});

let closing: Promise<void> | undefined;
function shutdown(): Promise<void> {
  return (closing ??= (async () => {
    // The host owns the time limit: open streams and WebSockets can outlive the window.
    setTimeout(() => Deno.exit(1), 5_000);
    await rpc.close();
    await server.shutdown();
    await app.close();
    Deno.exit(0);
  })());
}

window.addEventListener('close', () => void shutdown());
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  Deno.addSignalListener(signal, () => void shutdown());
}

window.navigate(`${origin}/__desktop/session?token=${encodeURIComponent(bootstrapToken!)}`);
```

Pass `--unstable-no-legacy-abort` to Deno so cancelled streaming renders propagate `req.signal`
aborts. When you build the app with `deno desktop`, include both `--include .output/public`
and `--include .output/server` so Nitro's `import.meta.url` asset lookup reads embedded static files
from any working directory. See [`@netscript/fresh-runtime`](/reference/fresh-runtime/#production-server-entrypoints)
for startup, `waitUntil`, WebSocket, and shutdown details.

## 3. Call the contract from the webview

The client infers its types from your existing service contract. You need no ambient
`bindings.d.ts`, hand-written JSON protocol, or duplicate RPC contract:

```ts
import { createDesktopServiceClient } from '@netscript/sdk/desktop';
import { appContract } from '../contracts/app.ts';

export const desktopApi = createDesktopServiceClient({ contract: appContract });
const session = await desktopApi.sessions.get({ id: 'session-42' });
```

Outside Deno Desktop, construct this client only behind the same desktop gate. Browser and Aspire
data paths keep using the normal SDK transport.

## 4. Wire native chrome without hiding policy

`createDesktopChrome` handles the mechanics: declarative menu translation, stable action-ID
dispatch, feature-gated dialogs and notifications, documented window operations, replacement, and
cleanup. Your host decides what each action means:

```ts
import { createDesktopChrome } from '@netscript/fresh-ui/desktop';

const chrome = createDesktopChrome({
  window,
  tray: {
    tooltip: 'NetScript Studio',
    menu: [
      { type: 'action', id: 'show-window', label: 'Show window' },
      { type: 'separator' },
      { type: 'role', role: 'quit' },
    ],
  },
  onAction(event) {
    if (event.actionId === 'show-window') chrome.show();
  },
});
```

It exposes only documented operations: title, show, hide, focus, reload, and close. There are no
minimize or maximize controls, and `dispose()` releases listeners and tray state without exiting
the application.

## 5. Render desktop-gated, app-owned controls

The copied controls emit intents. Connect them to an active lifecycle in a small island, and keep
ordinary page content outside the gate:

```tsx
import DesktopOnly from '@app/islands/DesktopOnly.tsx';
import { DesktopWindowChrome } from '@app/components/ui/mod.ts';

export function NativeChrome() {
  return (
    <DesktopOnly>
      <DesktopWindowChrome
        title='NetScript Studio'
        actions={['focus', 'reload', 'hide', 'close']}
        onAction={(action) => chrome.performWindowAction(action)}
      />
    </DesktopOnly>
  );
}
```

Use `DesktopTrayMenu`, `DesktopDialog`, and `DesktopNotification` the same way. Their callbacks
carry declarations or requests to the host controller; server rendering stays side-effect free.

## 6. Render update-ready events exhaustively

Pass the ready event from `@netscript/sdk/auto-update` directly to `DesktopUpdatePrompt`.
Automatic updates say **“Update ready — restart to apply”**. <!-- copy-ok: dash quotes the fixed update-prompt label -->
The manual branch uses the event's verified `manualUpdateUrl` for the Windows installer; do not infer
the branch from platform strings.

```tsx
<DesktopUpdatePrompt event={readyEvent} onRestart={requestApplicationRestart} />;
```

## Verify both modes

1. Run the Fresh app in a browser or under Aspire and open `/design/components`. Desktop controls
   render as previews, `DesktopOnly` emits no native-only content, and the console stays clean.
2. Test action IDs and controller results with injected structural capabilities, not ambient global
   declarations.
3. Package the app and smoke-test it natively.

> [!WARNING]
> The browser gallery validates composition and browser-safe behavior only. It does not validate
> native window, tray, dialog or notification behavior; only a packaged-runtime check does.

## Next steps

Adapt the rest of the app with [Customize Fresh UI](/web-layer/how-to/customize-fresh-ui/). See
also the [`@netscript/fresh`](/reference/fresh/), [`@netscript/sdk`](/reference/sdk/), and
[`@netscript/fresh-ui`](/reference/fresh-ui/) references.
