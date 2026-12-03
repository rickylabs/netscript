/**
 * A2UI MCP Catalog `McpApp` component binding (`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`).
 *
 * Treats every declarative field on a model-authored A2UI `McpApp` node (`htmlContent`,
 * `allowedTools`, `allowedFunctions`, `data.paths`, `csp`, `permissions`) as an untrusted request
 * strictly intersected against host-owned {@link McpAppHostPolicy} grants:
 * - `htmlContent` is **denied by default** unless `hostPolicy.allowModelHtmlApps === true`.
 * - `allowedTools`, `allowedFunctions`, `data.paths`, `csp`, and `permissions` are strictly
 *   intersected (`requested ∩ hostPolicy`, and `data.paths` is additionally restricted to the
 *   surface's `'guest-readable'` visibility set when present).
 * - Guest tool calls outside the intersected `allowedTools` set fail closed before reaching
 *   `hostPolicy.onCallTool`.
 * - Data path sync uses synchronous write-lock echo suppression + structural equality checks.
 *
 * @module
 */

import { h, type JSX } from 'preact';
import { A2UI_MCP_CATALOG_ID } from '@netscript/ai/a2ui/mcp';
import type { McpUiResourceCsp, McpUiResourcePermissionsInput } from '@netscript/ai/mcp-apps';
import type {
  A2uiComponentRegistryEntry,
  A2uiComponentRenderer,
  A2uiRenderContext,
} from '../../a2ui/domain/registry-types.ts';
import { areValuesStructurallyEqual } from '../../a2ui/domain/signal-bridge.ts';
import { resolveEffectiveMcpAppGrant } from '../domain/policy-intersection.ts';
import type {
  McpAppDeclarativeRequest,
  McpAppHostPolicy,
  McpAppToolCallRequest,
  McpAppToolCallResult,
} from '../domain/types.ts';
import { McpAppFrame } from './McpAppFrame.tsx';

function asStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

function asStringRecord(value: unknown): Readonly<Record<string, string>> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function extractDeclarativeRequest(
  props: Readonly<Record<string, unknown>>,
  ctx: A2uiRenderContext,
): McpAppDeclarativeRequest {
  const rawHtml = props.htmlContent !== undefined
    ? ctx.readDynamicValue(props.htmlContent)
    : undefined;
  const rawUri = props.resourceUri !== undefined
    ? ctx.readDynamicValue(props.resourceUri)
    : undefined;
  const rawTitle = props.title !== undefined ? ctx.readDynamicValue(props.title) : undefined;
  const rawData =
    typeof props.data === 'object' && props.data !== null && !Array.isArray(props.data)
      ? (props.data as Record<string, unknown>)
      : undefined;
  return {
    htmlContent: typeof rawHtml === 'string' ? rawHtml : undefined,
    resourceUri: typeof rawUri === 'string' ? rawUri : undefined,
    title: typeof rawTitle === 'string' ? rawTitle : undefined,
    allowedTools: asStringArray(props.allowedTools),
    allowedFunctions: asStringArray(props.allowedFunctions),
    data: rawData ? { paths: asStringRecord(rawData.paths) } : undefined,
    csp: typeof props.csp === 'object' && props.csp !== null && !Array.isArray(props.csp)
      ? (props.csp as McpUiResourceCsp)
      : undefined,
    permissions: typeof props.permissions === 'object' && props.permissions !== null &&
        !Array.isArray(props.permissions)
      ? (props.permissions as McpUiResourcePermissionsInput)
      : undefined,
  };
}

/**
 * Create a catalog-qualified {@link A2uiComponentRegistryEntry} binding
 * `(A2UI_MCP_CATALOG_ID, "McpApp")` to {@link McpAppFrame} guarded by host-owned
 * {@link McpAppHostPolicy}.
 *
 * Register the returned entry via `createFreshUiA2uiRegistry({ extraEntries: [createMcpAppComponent(policy)] })`.
 *
 * @param hostPolicy Host-owned capability grants and sandbox proxy configuration.
 * @returns Registry entry for the official A2UI MCP Catalog `McpApp` component.
 */
export function createMcpAppComponent(
  hostPolicy: McpAppHostPolicy,
): A2uiComponentRegistryEntry {
  const nodeSyncState = new Map<
    string,
    {
      snapshotJson: string;
      toolInput: Readonly<Record<string, unknown>> | undefined;
      suppressedGuestJson: string | undefined;
    }
  >();

  const serializeSnapshot = (
    dataSnapshot: Readonly<Record<string, unknown>>,
    allowedFunctions: readonly string[],
  ): string => {
    try {
      return JSON.stringify({ data: dataSnapshot, allowedFunctions });
    } catch {
      return '';
    }
  };

  const renderer: A2uiComponentRenderer = (props, ctx): JSX.Element => {
    const request = extractDeclarativeRequest(props, ctx);
    const decision = resolveEffectiveMcpAppGrant(request, hostPolicy, ctx.guestReadablePaths);

    if (!decision.allowed) {
      hostPolicy.onError?.({ code: decision.code, message: decision.message });
      return h(
        'div',
        {
          role: 'alert',
          class: 'ns-a2ui-mcp-app',
          'data-a2ui-component': 'McpApp',
          'data-a2ui-mcp-app-denied': decision.code,
        },
        decision.message,
      );
    }

    const { grant } = decision;
    const allowedToolSet = new Set(grant.allowedTools);
    const nodeKey = `${ctx.surfaceId}:${ctx.node.id}`;

    // Synchronously read ONLY intersected, guest-readable bound data paths via signals.
    const syncedDataSnapshot: Record<string, unknown> = {};
    for (const [alias, pointer] of Object.entries(grant.dataPaths)) {
      syncedDataSnapshot[alias] = ctx.getPathSignal(pointer).value;
    }

    // Persistent per-node echo suppression prevents guest -> host -> guest feedback loops
    // by preserving referential identity of `toolInput` when the updated snapshot matches what
    // the guest just wrote (or when the snapshot is unchanged across sibling renders).
    const snapshotJson = serializeSnapshot(syncedDataSnapshot, grant.allowedFunctions);
    const prevState = nodeSyncState.get(nodeKey);
    let effectiveToolInput: Readonly<Record<string, unknown>> | undefined;
    if (Object.keys(syncedDataSnapshot).length === 0) {
      effectiveToolInput = undefined;
      nodeSyncState.set(nodeKey, {
        snapshotJson,
        toolInput: undefined,
        suppressedGuestJson: undefined,
      });
    } else if (
      prevState &&
      (prevState.suppressedGuestJson === snapshotJson || prevState.snapshotJson === snapshotJson)
    ) {
      effectiveToolInput = prevState.toolInput;
      nodeSyncState.set(nodeKey, {
        snapshotJson,
        toolInput: prevState.toolInput,
        suppressedGuestJson: undefined,
      });
    } else {
      effectiveToolInput = {
        data: syncedDataSnapshot,
        allowedFunctions: [...grant.allowedFunctions],
      };
      nodeSyncState.set(nodeKey, {
        snapshotJson,
        toolInput: effectiveToolInput,
        suppressedGuestJson: undefined,
      });
    }

    const guardedOnCallTool = async (
      toolRequest: McpAppToolCallRequest,
    ): Promise<McpAppToolCallResult> => {
      if (!allowedToolSet.has(toolRequest.name) || !hostPolicy.onCallTool) {
        hostPolicy.onError?.({
          code: 'MCP_APP_TOOL_DENIED',
          message:
            `Tool "${toolRequest.name}" is not in the effective intersected allowedTools set.`,
        });
        return {
          isError: true,
          content: [{ type: 'text', text: `Tool "${toolRequest.name}" is not permitted.` }],
        };
      }
      return await hostPolicy.onCallTool(toolRequest);
    };

    const guardedOnUpdateModelContext = async (
      params: Readonly<Record<string, unknown>>,
    ): Promise<void> => {
      const structured = params.structuredContent;
      if (typeof structured === 'object' && structured !== null && !Array.isArray(structured)) {
        const record = structured as Record<string, unknown>;
        let wroteAny = false;
        const postWriteSnapshot: Record<string, unknown> = {};
        for (const [alias, pointer] of Object.entries(grant.dataPaths)) {
          postWriteSnapshot[alias] = ctx.getPathSignal(pointer).peek();
        }
        for (const [alias, pointer] of Object.entries(grant.writableDataPaths)) {
          if (!Object.hasOwn(record, alias)) continue;
          const nextValue = record[alias];
          const prevValue = ctx.getPathSignal(pointer).peek();
          if (!areValuesStructurallyEqual(prevValue, nextValue)) {
            postWriteSnapshot[alias] = nextValue;
            wroteAny = true;
            ctx.writeBoundValue({ '@path': pointer }, nextValue);
          }
        }
        if (wroteAny) {
          const current = nodeSyncState.get(nodeKey);
          nodeSyncState.set(nodeKey, {
            snapshotJson: current?.snapshotJson ?? '',
            toolInput: current?.toolInput,
            suppressedGuestJson: serializeSnapshot(postWriteSnapshot, grant.allowedFunctions),
          });
        }
      }
      if (hostPolicy.onUpdateModelContext) {
        await hostPolicy.onUpdateModelContext(params);
      }
    };

    return h(McpAppFrame, {
      sandboxProxyUrl: hostPolicy.sandboxProxyUrl,
      hostOrigin: hostPolicy.hostOrigin,
      resourceHtml: grant.html,
      resourceUri: request.resourceUri ?? `a2ui-mcp-app://${ctx.surfaceId}/${ctx.node.id}`,
      csp: grant.csp,
      permissions: grant.permissions,
      theme: hostPolicy.theme,
      colorScheme: hostPolicy.colorScheme,
      customStylesBundle: hostPolicy.customStylesBundle,
      linkPolicy: hostPolicy.linkPolicy,
      disallowedCspOrigins: hostPolicy.disallowedOrigins,
      title: request.title ?? 'MCP App',
      toolInput: effectiveToolInput,
      onCallTool: guardedOnCallTool,
      onOpenLink: hostPolicy.onOpenLink,
      onDownloadFile: hostPolicy.onDownloadFile,
      onUpdateModelContext: guardedOnUpdateModelContext,
      onError: hostPolicy.onError,
    });
  };

  return {
    catalogId: A2UI_MCP_CATALOG_ID,
    componentName: 'McpApp',
    renderer,
  };
}
