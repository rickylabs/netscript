import type { VNode } from 'preact';
import { useState } from 'preact/hooks';
import {
  type InboxInstantLike,
  notificationAge,
  notificationAnatomy,
  type NotificationLabels,
  notificationParts,
  type PushDeviceSummary,
  type PushSubscriptionModel,
} from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from './button.tsx';

export interface PushDeviceListProps {
  model: PushSubscriptionModel;
  now?: InboxInstantLike;
  labels?: NotificationLabels;
}
export function PushDeviceList({ model, now, labels }: PushDeviceListProps): VNode {
  const part = notificationParts('push-device-list');
  const { devices, busy, message } = model.snapshot.value;
  const [confirm, set] = useState<PushDeviceSummary | 'browser'>();
  const browser = confirm === 'browser';
  return (
    <section
      {...notificationAnatomy.devices(busy)}
      class='ns-notification-form'
      data-state={browser ? 'disconnect-browser' : confirm ? 'revoke' : 'devices'}
    >
      {confirm
        ? (
          <div role='group' aria-label='Confirm removal'>
            <strong>
              {browser
                ? 'Disconnect this browser for everyone?'
                : 'Remove ' + confirm.deviceLabel + ' from this account?'}
            </strong>
            <p>
              {browser
                ? 'All accounts using this app in this browser will stop receiving push alerts. Your other devices stay connected.'
                : 'Only this account will stop receiving alerts on that device.'}
            </p>
            <Button variant='ghost' disabled={busy} onClick={() => set(undefined)}>Cancel</Button>
            <Button
              variant='destructive'
              loading={busy}
              onClick={async () => {
                if (browser) await model.disconnectBrowser();
                else await model.revoke(confirm.bindingId);
                set(undefined);
              }}
            >
              {browser ? 'Disconnect browser' : 'Remove device'}
            </Button>
          </div>
        )
        : (
          <>
            {!devices.length && <p>No devices registered.</p>}
            <ul>
              {devices.map((device) => (
                <li {...part('item')} key={device.bindingId} data-state={device.status ?? 'active'}>
                  <span {...part('device-icon')}>
                    <Icon name='bell' />
                  </span>
                  <strong {...part('label')}>{device.deviceLabel}</strong>
                  {device.isCurrentDevice && <span {...part('current-badge')}>This browser</span>}
                  {device.status === 'revoked'
                    ? 'Revoked'
                    : device.status === 'stale'
                    ? 'Reconnect needed'
                    : null}
                  {device.lastActiveAt && (() => {
                    const age = notificationAge(device.lastActiveAt, now, labels);
                    const justNowLabel = labels?.justNow ?? 'now';
                    return (
                      <small {...part('last-active')}>
                        {age === justNowLabel ? 'Active now' : `Active ${age} ago`}
                      </small>
                    );
                  })()}
                  {device.status !== 'revoked' && (
                    <div>
                      <Button
                        data-part='test-btn'
                        variant='ghost'
                        disabled={busy || device.status === 'stale'}
                        onClick={() => model.test(device.bindingId)}
                      >
                        Send test
                      </Button>
                      <Button
                        data-part='revoke-btn'
                        variant='outline'
                        disabled={busy}
                        onClick={() =>
                          set(device)}
                      >
                        Remove device
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {devices.some((d) => d.isCurrentDevice) && (
              <div>
                <Button
                  data-part='disconnect-browser-btn'
                  variant='destructive'
                  disabled={busy}
                  onClick={() => set('browser')}
                >
                  Disconnect browser
                </Button>
              </div>
            )}
          </>
        )}
      <span role='status'>{message}</span>
    </section>
  );
}
