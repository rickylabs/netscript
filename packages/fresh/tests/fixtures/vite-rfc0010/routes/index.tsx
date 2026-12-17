// @ts-types="../styles.ts"
import '@app/styles';
import { Signal } from '@preact/signals';
// @ts-types="../plugin/state.ts"
import { PluginSignal } from '@plugins/jobs/state.ts';
// @ts-types="../plugin/islands/JobsBadge.tsx"
import JobsBadge from '@plugins/jobs/islands/JobsBadge.tsx';
import type { JSX } from 'preact';
import HostControls from '../islands/HostControls.tsx';

export default function Index(): JSX.Element {
  return (
    <main data-ssr-shared={String(Signal === PluginSignal)}>
      <h1 id='overridden' class='jobs-title'>Host dashboard</h1>
      <p id='plugin-only' class='jobs-note'>Styled by the plugin</p>
      <HostControls />
      <JobsBadge />
    </main>
  );
}
