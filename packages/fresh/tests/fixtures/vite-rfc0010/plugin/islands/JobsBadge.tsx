import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
// @ts-types="@preact/signals"
import { computed, effect } from '@preact/signals-core';
import { hostJobs, PluginSignal } from '../state.ts';

const doubled = computed(() => hostJobs.value && hostJobs.value.value * 2);

export default function JobsBadge(): JSX.Element {
  const [seen, update] = useState({ jobs: 0, doubled: 0, shared: false });
  useEffect(() =>
    effect(() => {
      const jobs = hostJobs.value;
      if (jobs) {
        update({
          jobs: jobs.value,
          doubled: doubled.value ?? 0,
          shared: jobs instanceof PluginSignal,
        });
      }
    }), []);
  return (
    <output id='plugin' data-shared={String(seen.shared)}>
      Plugin jobs: {seen.jobs} / {seen.doubled}
    </output>
  );
}
