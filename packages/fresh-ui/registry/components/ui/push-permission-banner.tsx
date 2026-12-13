import type { VNode } from 'preact';
import {
  notificationAnatomy,
  notificationParts,
  type PushEnrollmentState,
  type PushSubscriptionModel,
} from '@netscript/fresh-ui/interactive';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button } from './button.tsx';

const copy: Record<PushEnrollmentState, [string, string, string?]> = {
  default: [
    'Get updates on this device',
    'Choose which notifications can reach you.',
    'Set up push',
  ],
  'prompt-pre-permission': [
    'Allow push notifications?',
    'Your browser will ask for permission.',
    'Continue',
  ],
  'granted-unsubscribed': [
    'Push is off for this account',
    'Reconnect to receive alerts here.',
    'Reconnect',
  ],
  subscribed: ['Push is on for this device', 'Only selected categories can send alerts.'],
  denied: ['Push is blocked', 'Allow notifications in your browser’s site settings, then reload.'],
  unsupported: ['Push isn’t available in this browser', 'You can still read updates here.'],
  'ios-a2hs-required': [
    'Add this app to your Home Screen',
    'In Safari, use Share → Add to Home Screen, then open the app.',
  ],
  'in-app-browser': ['Open in your browser', 'Use your regular browser to set up push.'],
  'cap-reached': [
    'Device limit reached',
    'Remove a device before adding another.',
    'Manage devices',
  ],
  'subscription-error': [
    'Couldn’t connect this device',
    'Your inbox is still available.',
    'Try again',
  ],
};
export function PushPermissionBanner(
  { model, onDismiss, onDevices }: {
    model: PushSubscriptionModel;
    onDismiss: () => void;
    onDevices: () => void;
  },
): VNode {
  const part = notificationParts('push-permission-banner');
  const { state, busy } = model.snapshot.value;
  const [title, body, action] = copy[state];
  return (
    <section
      {...notificationAnatomy.permission(state, busy)}
      class='ns-notification-notice'
    >
      <span {...part('icon')}>
        <Icon name={state === 'subscribed' ? 'circle-check' : 'info'} size={20} />
      </span>
      <div>
        <strong {...part('title')}>{title}</strong>
        <div {...part('body')}>{body}</div>
        {action && (
          <span {...part('action')}>
            <Button
              variant='outline'
              loading={busy}
              onClick={state === 'default'
                ? model.prompt
                : state === 'cap-reached'
                ? onDevices
                : model.subscribe}
            >
              {action}
            </Button>
          </span>
        )}
      </div>
      <button {...part('dismiss')} type='button' onClick={onDismiss} aria-label='Dismiss'>
        <Icon name='x' />
      </button>
    </section>
  );
}
