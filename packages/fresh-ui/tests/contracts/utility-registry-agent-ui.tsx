import A2uiSurfaceIsland from '../../registry/islands/A2uiSurfaceIsland.tsx';
import McpAppFrameIsland from '../../registry/islands/McpAppFrameIsland.tsx';
import { FlowDiagram } from '../../registry/components/ui/flow-diagram.tsx';
import { ToolApprovalCard } from '../../registry/components/ui/tool-approval-card.tsx';
import type { ContractRenderFixture } from './style-provider.ts';

export const registryAgentUiFixtures: readonly ContractRenderFixture[] = [
  {
    component: 'a2ui-surface',
    scenario: 'host shell with waiting content',
    props: ['surfaceId', 'waitingFallback', 'class'],
    render: () => (
      <A2uiSurfaceIsland
        surfaceId='contract-surface'
        waitingFallback={<span>Waiting for surface</span>}
        class='fixture-surface'
      />
    ),
  },
  {
    component: 'mcp-app-frame',
    scenario: 'host shell with loading content',
    props: ['sandboxProxyUrl', 'fallback', 'class'],
    render: () => (
      <McpAppFrameIsland
        sandboxProxyUrl='https://sandbox.example/proxy'
        fallback={<span>Waiting for resource</span>}
        class='fixture-frame'
      />
    ),
  },
  {
    component: 'flow-diagram',
    scenario: 'empty figure',
    props: ['nodes'],
    attributes: ['data-direction'],
    render: () => <FlowDiagram nodes={[]} />,
  },
  {
    component: 'flow-diagram',
    scenario: 'vertical selectable graph',
    props: ['nodes', 'edges', 'direction', 'title', 'onSelectNode'],
    parts: [
      'title',
      'node-item',
      'node',
      'node-label',
      'node-subtitle',
      'connector',
      'edges',
      'edge',
    ],
    attributes: ['data-direction', 'data-status'],
    render: () => (
      <FlowDiagram
        title='Workflow'
        direction='vertical'
        nodes={[
          { id: 'start', label: 'Start', subtitle: 'Queued', status: 'active' },
          { id: 'finish', label: 'Finish' },
        ]}
        edges={[{ from: 'start', to: 'finish', label: 'continue' }]}
        onSelectNode={() => {}}
      />
    ),
  },
  {
    component: 'tool-approval-card',
    scenario: 'pending approval',
    props: ['intentId', 'operation', 'summary'],
    attributes: ['data-state', 'data-risk'],
    render: () => (
      <ToolApprovalCard intentId='fixture-id' operation='config.save' summary='Save settings' />
    ),
  },
  {
    component: 'tool-approval-card',
    scenario: 'expired high-risk approval',
    props: ['intentId', 'operation', 'summary', 'state', 'risk'],
    attributes: ['data-state', 'data-risk'],
    render: () => (
      <ToolApprovalCard
        intentId='fixture-id'
        operation='config.save'
        summary='Save settings'
        state='expired'
        risk='high'
      />
    ),
  },
];
