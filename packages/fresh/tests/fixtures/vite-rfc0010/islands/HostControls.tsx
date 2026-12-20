import { type Signal, useSignal } from '@preact/signals';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
// @ts-types="../plugin/state.ts"
import { hostJobs } from '@plugins/jobs/state.ts';

export default function HostControls(): JSX.Element {
  const jobs: Signal<number> = useSignal(10);
  // Hand the host's live signal to the plugin. A copied value could not update the badge.
  useEffect(() => {
    hostJobs.value = jobs;
  }, []);
  return (
    <button id='host' type='button' onClick={() => jobs.value++}>Host jobs: {jobs.value}</button>
  );
}
