/**
 * Starter resource scaffolders emitted by `netscript plugin install notifications`.
 *
 * Includes the typed contract starter, browser SDK wiring, and a zero-PII constant-fallback
 * Service Worker (`static/notifications-sw.js`) required by Chromium/Firefox for `PushManager`.
 *
 * @module
 */

import {
  type ItemScaffolder,
  type ScaffoldArtifact,
  textArtifact,
} from '@netscript/plugin/adapter';

/** Input for starter contract scaffolding. */
export interface NotificationsContractScaffolderInput {
  /** Destination path relative to workspace root (default `'notifications/contract.ts'`). */
  readonly path?: string;
}

/** Default input for {@linkcode notificationsContractScaffolder}. */
export const DEFAULT_NOTIFICATIONS_CONTRACT_INPUT: NotificationsContractScaffolderInput = {
  path: 'notifications/contract.ts',
};

/** Emit a browser-safe starter `NotificationContract`. */
export const notificationsContractScaffolder: ItemScaffolder<NotificationsContractScaffolderInput> =
  {
    name: 'notifications-contract',
    emit(input: NotificationsContractScaffolderInput): readonly ScaffoldArtifact[] {
      const targetPath = input.path ?? 'notifications/contract.ts';
      return [
        textArtifact(
          targetPath,
          `/** Browser-safe application notification contract (safe to import in Fresh islands). */
import { z } from 'zod';
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';

export const systemAnnouncementKind = defineNotificationKind({
  kind: 'system.announcement',
  category: 'general',
  severity: 'info',
  payload: z.object({
    headline: z.string().min(1),
    summary: z.string().optional(),
    url: z.string().optional(),
  }),
});

export const notificationsContract = defineNotificationContract({
  version: 1,
  categories: {
    general: {
      label: 'General',
      description: 'Workspace updates and announcements',
      defaultChannels: ['in_app', 'push'],
    },
  },
  kinds: [systemAnnouncementKind],
});
`,
        ),
      ];
    },
  };

/** Input for starter Service Worker scaffolding. */
export interface NotificationsSwScaffolderInput {
  /** Destination path relative to workspace root (default `'static/notifications-sw.js'`). */
  readonly path?: string;
}

/** Default input for {@linkcode notificationsServiceWorkerScaffolder}. */
export const DEFAULT_NOTIFICATIONS_SW_INPUT: NotificationsSwScaffolderInput = {
  path: 'static/notifications-sw.js',
};

/**
 * Emit a zero-PII constant-fallback W3C Push Service Worker starter.
 *
 * Handles Declarative Web Push payloads (`web_push: 8030`) on browsers without native Declarative
 * support, always enforces same-origin `navigate` URL checks, and falls back to a constant visible
 * notification so Chrome/Firefox never silently revoke push permission.
 */
export const notificationsServiceWorkerScaffolder: ItemScaffolder<NotificationsSwScaffolderInput> =
  {
    name: 'notifications-service-worker',
    emit(input: NotificationsSwScaffolderInput): readonly ScaffoldArtifact[] {
      const targetPath = input.path ?? 'static/notifications-sw.js';
      return [
        textArtifact(
          targetPath,
          `// NetScript Notifications Service Worker (zero-PII constant fallback + same-origin guard)
const FALLBACK_TITLE = 'New notification';
const FALLBACK_BODY = 'Open the app to view your update.';
const FALLBACK_URL = '/';

function toSafeSameOriginUrl(candidate) {
  try {
    const resolved = new URL(String(candidate || FALLBACK_URL), self.location.origin);
    if (resolved.origin !== self.location.origin) return new URL(FALLBACK_URL, self.location.origin).href;
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
      return new URL(FALLBACK_URL, self.location.origin).href;
    }
    if (resolved.username !== '' || resolved.password !== '') {
      return new URL(FALLBACK_URL, self.location.origin).href;
    }
    return resolved.href;
  } catch {
    return new URL(FALLBACK_URL, self.location.origin).href;
  }
}

self.addEventListener('push', (event) => {
  let title = FALLBACK_TITLE;
  let body = FALLBACK_BODY;
  let navigate = FALLBACK_URL;
  let tag;

  if (event.data) {
    try {
      const parsed = event.data.json();
      const notif = parsed && parsed.web_push === 8030 && parsed.notification
        ? parsed.notification
        : parsed;
      if (notif && typeof notif.title === 'string' && notif.title.length > 0) title = notif.title;
      if (notif && typeof notif.body === 'string') body = notif.body;
      if (notif && typeof notif.navigate === 'string') navigate = notif.navigate;
      if (notif && typeof notif.tag === 'string') tag = notif.tag;
    } catch {
      // Malformed payload: display constant fallback so browsers never penalize silent push.
    }
  }

  const safeUrl = toSafeSameOriginUrl(navigate);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      ...(tag ? { tag } : {}),
      data: { navigate: safeUrl },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = toSafeSameOriginUrl(event.notification.data && event.notification.data.navigate);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url === targetUrl && 'focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    }),
  );
});
`,
        ),
      ];
    },
  };
