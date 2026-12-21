/**
 * Browser-only Pattern 3 helper (`mountA2uiInMcpApp`) — pairs `@modelcontextprotocol/ext-apps`
 * (`App` + `PostMessageTransport`) with {@link createA2uiSurfaceStore} and {@link A2uiSurface}
 * so NetScript services can serve self-contained MCP Apps that render A2UI surfaces inside
 * non-A2UI hosts (Claude Desktop, ChatGPT, VS Code).
 *
 * @module
 */

import { h, render } from 'preact';
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
  PostMessageTransport,
} from '@modelcontextprotocol/ext-apps';
import {
  type A2uiCatalogDefinition,
  type A2uiSurfaceStore,
  type ActionMessage,
  createA2uiSurfaceStore,
  createOriginCheckedLinkPolicy,
  type OriginCheckedLinkPolicy,
} from '@netscript/ai/a2ui';
import { extractA2uiMcpResources } from '@netscript/ai/a2ui/mcp';
import { FRESH_UI_PACKAGE_VERSION } from '../../package-metadata.generated.ts';
import type { A2uiComponentRegistry } from '../domain/registry-types.ts';
import { A2uiSurface } from '../presentation/A2uiSurface.tsx';
import { createFreshUiA2uiRegistry } from '../presentation/fresh-ui-components.tsx';

/** Structural MCP Apps guest client handle satisfied by `@modelcontextprotocol/ext-apps` `App`. */
export interface McpAppGuestClient {
  /** Send a user message back to the host application. */
  sendMessage(
    params: {
      readonly role: 'user';
      readonly content: { readonly type: 'text'; readonly text: string }[];
    },
  ): Promise<unknown>;
  /** Request that the host open an external link. */
  openLink(params: { readonly url: string }): Promise<unknown>;
  /** Close the guest MCP App connection cleanly. */
  close(): Promise<void>;
}

/** Options configuring {@link mountA2uiInMcpApp}. */
export interface MountA2uiInMcpAppOptions {
  /** Target DOM container where `<A2uiSurface>` will mount. */
  readonly container: Element;
  /** Default A2UI surface ID to display (updated automatically when tool results deliver a surface). */
  readonly surfaceId?: string;
  /** MCP App identity sent during `ui/initialize`. */
  readonly appInfo?: { readonly name: string; readonly version: string };
  /** Additional A2UI catalogs supported by the mounted surface store. */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** Custom component registry (defaults to {@link createFreshUiA2uiRegistry}). */
  readonly registry?: A2uiComponentRegistry;
  /** Origin-checked link policy governing `openUrl` and media URLs inside the mounted surface. */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Optional custom action handler; defaults to forwarding actions via `app.sendMessage`. */
  readonly onAction?: (action: ActionMessage, app: McpAppGuestClient) => void | Promise<void>;
  /** Whether to connect automatically using `PostMessageTransport(window.parent, window.parent)` (default `true`). */
  readonly autoConnect?: boolean;
}

/** Active mount handle returned by {@link mountA2uiInMcpApp}. */
export interface MountedA2uiMcpApp {
  /** Connected `@modelcontextprotocol/ext-apps` guest app client. */
  readonly app: McpAppGuestClient;
  /** Backing reactive {@link A2uiSurfaceStore}. */
  readonly store: A2uiSurfaceStore;
  /** Unmount the Preact tree and close the MCP App bridge cleanly. */
  readonly unmount: () => Promise<void>;
}

function applyHostContextToDocument(context: McpUiHostContext | undefined): void {
  if (!context || typeof document === 'undefined') return;
  if (context.theme === 'light' || context.theme === 'dark') {
    applyDocumentTheme(context.theme);
  }
  if (context.styles?.variables) {
    applyHostStyleVariables(context.styles.variables);
  }
  if (context.styles?.css?.fonts) {
    applyHostFonts(context.styles.css.fonts);
  }
}

/**
 * Mount a reactive `<A2uiSurface>` inside an MCP App guest document, automatically bridging
 * host `tool-result` `application/a2ui+json` blocks, host context style variables, and
 * outbound A2UI user actions through `@modelcontextprotocol/ext-apps`.
 *
 * @param options Container, app identity, catalogs, registry, and lifecycle hooks.
 * @returns Active {@link MountedA2uiMcpApp} handle.
 */
export async function mountA2uiInMcpApp(
  options: MountA2uiInMcpAppOptions,
): Promise<MountedA2uiMcpApp> {
  const linkPolicy = options.linkPolicy ?? createOriginCheckedLinkPolicy();
  const registry = options.registry ?? createFreshUiA2uiRegistry();
  const app = new App(
    options.appInfo ?? { name: 'netscript-a2ui-mcp-app', version: FRESH_UI_PACKAGE_VERSION },
    {},
  );

  const store = createA2uiSurfaceStore({
    catalogs: options.catalogs,
    linkPolicy,
    onOpenUrl: (url) => {
      void app.openLink({ url });
    },
  });

  let activeSurfaceId = options.surfaceId ?? 'main';

  const renderSurface = (): void => {
    render(
      h(A2uiSurface, {
        store,
        surfaceId: activeSurfaceId,
        catalogs: options.catalogs,
        registry,
        linkPolicy,
        onAction: async (actionMessage) => {
          if (options.onAction) {
            await options.onAction(actionMessage, app);
            return;
          }
          await app.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: JSON.stringify(actionMessage) }],
          });
        },
      }),
      options.container,
    );
  };

  app.onhostcontextchanged = (context) => {
    applyHostContextToDocument(context);
  };

  app.ontoolresult = (result) => {
    const extracted = extractA2uiMcpResources(result);
    for (const resource of extracted) {
      for (const message of resource.messages ?? []) {
        store.processMessage(message);
        if ('createSurface' in message) {
          activeSurfaceId = message.createSurface.surfaceId;
        }
      }
    }
    renderSurface();
  };

  renderSurface();

  if (options.autoConnect !== false && typeof globalThis.parent === 'object' && globalThis.parent) {
    const transport = new PostMessageTransport(globalThis.parent, globalThis.parent);
    await app.connect(transport);
    applyHostContextToDocument(app.getHostContext());
  }

  return {
    app,
    store,
    unmount: async (): Promise<void> => {
      render(null, options.container);
      await app.close();
    },
  };
}
