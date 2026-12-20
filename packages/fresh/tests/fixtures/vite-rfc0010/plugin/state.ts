// The plugin depends on the core package only. It never imports the host's Preact adapter.
// @ts-types="@preact/signals"
import { type ReadonlySignal, Signal, signal } from '@preact/signals-core';

export { Signal as PluginSignal };

/** Slot for the signal created by a host island. */
export const hostJobs: Signal<ReadonlySignal<number> | undefined> = signal(undefined);
