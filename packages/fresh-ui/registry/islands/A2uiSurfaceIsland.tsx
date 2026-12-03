/**
 * @component A2uiSurfaceIsland
 * @layer 3
 * @depends theme-seed
 * @description Copy-owned Preact island rendering declarative A2UI v1.0 surfaces with Fresh UI
 * components and posting user-triggered actions to a server A2UI action endpoint.
 */

import type { VNode } from 'preact';
import { useMemo } from 'preact/hooks';
import type {
  ActionMessage,
  AgentToRendererMessage,
  CallAgentFunctionMessage,
  OriginCheckedLinkPolicy,
} from '@netscript/ai/a2ui';
import {
  type A2uiActionDispatchContext,
  type A2uiComponentRegistry,
  type A2uiComponentRegistryEntry,
  A2uiSurface,
  type A2uiSurfaceProps,
  createFreshUiA2uiRegistry,
} from '@netscript/fresh-ui/a2ui';

/** Props for {@link A2uiSurfaceIsland}. */
export interface A2uiSurfaceIslandProps
  extends Omit<A2uiSurfaceProps, 'registry' | 'onAction' | 'onCallAgentFunction'> {
  /** Streaming or pre-materialized A2UI v1.0 messages for the surface. */
  readonly messages?: readonly AgentToRendererMessage[];
  /** Optional custom `(catalogId, componentName)` entries merged onto the Fresh UI registry. */
  readonly customEntries?: readonly A2uiComponentRegistryEntry[];
  /** Optional prebuilt registry overriding {@link createFreshUiA2uiRegistry}. */
  readonly registry?: A2uiComponentRegistry;
  /** Optional link policy overriding the default fail-closed origin policy. */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Server endpoint accepting `RendererToAgentMessage` POST requests. Defaults to `'/api/a2ui/action'`. */
  readonly actionEndpoint?: string;
  /** Optional CSRF token sent as `X-CSRF-Token` on action POST requests. */
  readonly csrfToken?: string;
  /** Optional custom action handler replacing the default `fetch(actionEndpoint)` transport. */
  readonly onAction?: (
    message: ActionMessage,
    context: A2uiActionDispatchContext,
  ) => void | Promise<void>;
  /** Optional custom agent-function handler replacing the default `fetch(actionEndpoint)` transport. */
  readonly onCallAgentFunction?: (
    message: CallAgentFunctionMessage,
    context: A2uiActionDispatchContext,
  ) => void | Promise<void>;
  /** Optional callback receiving parsed JSON replies from the default action endpoint. */
  readonly onActionReply?: (reply: unknown) => void;
  /** Optional callback invoked when the default action POST fails. */
  readonly onActionError?: (error: Error) => void;
}

/**
 * Post an A2UI renderer message (`action` or `callAgentFunction`) to the server action endpoint,
 * propagating `X-NetScript-User-Activation: 1` whenever the interaction carried user activation.
 */
export async function postA2uiMessage(
  endpoint: string,
  payload: ActionMessage | CallAgentFunctionMessage,
  csrfToken?: string,
  userActivated?: boolean,
): Promise<unknown> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (csrfToken) headers['x-csrf-token'] = csrfToken;
  if (userActivated === true) headers['x-netscript-user-activation'] = '1';
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`A2UI action endpoint responded with HTTP ${response.status}.`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  return contentType.includes('application/json') ? await response.json() : undefined;
}

/**
 * Copy-owned A2UI v1.0 surface island binding `<A2uiSurface>` to `/api/a2ui/action`.
 */
export default function A2uiSurfaceIsland(props: A2uiSurfaceIslandProps): VNode {
  const {
    customEntries,
    registry: explicitRegistry,
    actionEndpoint = '/api/a2ui/action',
    csrfToken,
    onAction,
    onCallAgentFunction,
    onActionReply,
    onActionError,
    class: className,
    ...surfaceProps
  } = props;

  const registry = useMemo(() => {
    if (explicitRegistry) {
      return customEntries?.length ? explicitRegistry.extend(customEntries) : explicitRegistry;
    }
    const base = createFreshUiA2uiRegistry();
    return customEntries?.length ? base.extend(customEntries) : base;
  }, [explicitRegistry, customEntries]);

  const handleAction = async (
    message: ActionMessage,
    context: A2uiActionDispatchContext,
  ): Promise<void> => {
    if (onAction) {
      await onAction(message, context);
      return;
    }
    try {
      const reply = await postA2uiMessage(
        actionEndpoint,
        message,
        csrfToken,
        context.userActivated,
      );
      onActionReply?.(reply);
    } catch (error) {
      onActionError?.(error instanceof Error ? error : new Error(String(error)));
    }
  };

  const handleCallAgentFunction = async (
    message: CallAgentFunctionMessage,
    context: A2uiActionDispatchContext,
  ): Promise<void> => {
    if (onCallAgentFunction) {
      await onCallAgentFunction(message, context);
      return;
    }
    try {
      const reply = await postA2uiMessage(
        actionEndpoint,
        message,
        csrfToken,
        context.userActivated,
      );
      onActionReply?.(reply);
    } catch (error) {
      onActionError?.(error instanceof Error ? error : new Error(String(error)));
    }
  };

  return (
    <div
      class={className ? `ns-a2ui-surface-island ${className}` : 'ns-a2ui-surface-island'}
      data-scope='a2ui-surface'
      data-part='root'
      style={{
        display: 'block',
        width: '100%',
        color: 'var(--ns-fg)',
        fontFamily: 'var(--ns-font-sans)',
      }}
    >
      <A2uiSurface
        {...surfaceProps}
        registry={registry}
        onAction={handleAction}
        onCallAgentFunction={handleCallAgentFunction}
      />
    </div>
  );
}
