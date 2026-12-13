import { type ReadonlySignal, signal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import type {
  PushDeviceSummary,
  PushEnrollmentState,
  PushPermissionState,
  PushSubscriptionController,
} from './types.ts';

const presentation: Record<PushPermissionState, PushEnrollmentState> = {
  prompt: 'default',
  unsupported: 'unsupported',
  install_required: 'ios-a2hs-required',
  in_app_browser: 'in-app-browser',
  reactivate_required: 'granted-unsubscribed',
  subscribed: 'subscribed',
  denied: 'denied',
};
export interface PushSnapshot {
  readonly state: PushEnrollmentState;
  readonly busy: boolean;
  readonly devices: readonly PushDeviceSummary[];
  readonly message?: string;
}
export interface PushSubscriptionModel {
  readonly snapshot: ReadonlySignal<PushSnapshot>;
  readonly prompt: () => void;
  readonly subscribe: () => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly revoke: (bindingId: string) => Promise<void>;
  readonly disconnectBrowser: () => Promise<void>;
  readonly test: (bindingId: string) => Promise<void>;
}
export interface PushSubscriptionOptions {
  readonly controller?: PushSubscriptionController;
}

export function pushMachine({ controller }: PushSubscriptionOptions): PushSubscriptionModel {
  const snapshot = signal<PushSnapshot>({
    state: controller ? presentation[controller.state] : 'unsupported',
    devices: controller?.devices ?? [],
    busy: false,
  });
  function set(delta: Partial<PushSnapshot>) {
    snapshot.value = { ...snapshot.peek(), ...delta };
  }
  async function run(
    work: (controller: PushSubscriptionController) => Promise<Partial<PushSnapshot>>,
    enroll = false,
  ) {
    if (!controller || snapshot.peek().busy) return;
    set({ busy: true, message: undefined });
    try {
      set(await work(controller));
    } catch (error) {
      const cap = (error as { code?: string })?.code === 'TARGET_CAP_EXCEEDED';
      set(
        enroll
          ? { state: cap ? 'cap-reached' : 'subscription-error' }
          : { message: 'Could not update this device. Try again.' },
      );
    } finally {
      set({ busy: false });
    }
  }
  return {
    snapshot,
    prompt() {
      if (snapshot.peek().state === 'default') set({ state: 'prompt-pre-permission' });
    },
    subscribe: () =>
      run(async (c) => {
        const state = presentation[await c.subscribe()];
        set({ state });
        if (state !== 'subscribed') return {};
        try {
          return { devices: await c.refreshDevices() };
        } catch {
          return { message: 'Subscribed. Could not refresh the device list.' };
        }
      }, true),
    refresh: () => run(async (c) => ({ devices: await c.refreshDevices() })),
    revoke: (id) =>
      run(async (c) => {
        await c.revokeBinding(id);
        const { devices } = snapshot.peek();
        return {
          devices: devices.filter((d) => d.bindingId !== id),
          ...(devices.some((d) => d.bindingId === id && d.isCurrentDevice)
            ? { state: 'granted-unsubscribed' }
            : {}),
        };
      }),
    disconnectBrowser: () =>
      run(async (c) => {
        await c.disconnectThisBrowser();
        return {
          state: 'granted-unsubscribed',
          devices: snapshot.peek().devices.filter((d) => !d.isCurrentDevice),
        };
      }),
    test: (id) =>
      run(async (c) => {
        const result = await c.sendTest(id);
        return { message: result.ok ? 'Test sent.' : 'Test could not be sent.' };
      }),
  };
}

/** Permission is requested only by the explicit subscribe operation. */
export function usePushSubscription(options: PushSubscriptionOptions = {}): PushSubscriptionModel {
  return useMemo(() => pushMachine(options), [options.controller]);
}
