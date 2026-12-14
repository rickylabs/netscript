import type { ComponentChildren, VNode } from 'preact';
import { useState } from 'preact/hooks';
import {
  type InboxNotificationAction,
  notificationAnatomy,
  notificationParts,
} from '@netscript/fresh-ui/interactive';
import { Button } from './button.tsx';

export interface NotificationActionsProps {
  actions: readonly InboxNotificationAction[];
  onInvoke: (actionId: string, input?: unknown) => void;
  onReload?: () => void;
  renderInput?: (
    id: string,
    submit: (input: unknown) => void,
    cancel: () => void,
  ) => ComponentChildren;
  unavailable?: boolean;
}
export function NotificationActions(
  { actions, onInvoke, onReload, unavailable, renderInput }: NotificationActionsProps,
): VNode {
  const part = notificationParts('notification-actions');
  const [selected, select] = useState<string>();
  const active = actions.find((a) => a.id === selected);
  const state = unavailable
    ? 'expired'
    : active
    ? renderInput ? 'input-open' : 'confirming'
    : actions.find((a) => a.state === 'pending' || a.state === 'conflict' || a.state === 'failed')
      ?.state ??
      actions[0]?.state ?? 'idle';
  const cancel = () => select(undefined);
  const invoke = (id: string, input?: unknown) => {
    cancel();
    onInvoke(id, input);
  };
  return (
    <div
      {...notificationAnatomy.actions()}
      class='ns-notification-actions'
      data-state={state}
    >
      {unavailable
        ? <span {...part('status')}>Action expired</span>
        : active
        ? renderInput
          ? (
            <div {...part('input-form')}>
              {renderInput(active.id, (input) => invoke(active.id, input), cancel)}
            </div>
          )
          : (
            <div {...part('confirm-bar')}>
              Confirm {active.label}? <Button variant='ghost' onClick={cancel}>Cancel</Button>
              <Button variant={active.style} onClick={() => invoke(active.id)}>
                {active.label}
              </Button>
            </div>
          )
        : actions.map((action) => (
          <span key={action.id} {...part('action')} data-state={action.state}>
            {action.state === 'conflict'
              ? (
                onReload && (
                  <Button variant='ghost' onClick={onReload}>
                    Reload
                  </Button>
                )
              )
              : action.state !== 'completed' && (
                <Button
                  loading={action.state === 'pending'}
                  variant={action.style === 'secondary' ? 'ghost' : action.style}
                  onClick={() =>
                    action.confirm || action.style === 'destructive' || renderInput
                      ? select(action.id)
                      : invoke(action.id)}
                >
                  {action.state === 'failed' ? 'Retry · ' : ''}
                  {action.label}
                </Button>
              )}
            <span {...part('status')} role='status'>
              {action.resultSummary ??
                ({
                  idle: '',
                  pending: 'Working…',
                  completed: 'Completed',
                  failed: 'Action failed',
                  conflict: 'A newer update is available.',
                }[action.state])}
            </span>
          </span>
        ))}
    </div>
  );
}
