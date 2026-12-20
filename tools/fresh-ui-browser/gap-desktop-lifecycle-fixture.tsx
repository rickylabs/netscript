import { useEffect, useState } from 'preact/hooks';
import {
  DesktopDialog,
  type DesktopDialogKind,
  type DesktopDialogRequest,
  type DesktopDialogResult,
} from '../../packages/fresh-ui/registry/components/ui/desktop-dialog.tsx';
import {
  DesktopNotification,
  type DesktopNotificationRequest,
} from '../../packages/fresh-ui/registry/components/ui/desktop-notification.tsx';
import { DesktopUpdatePrompt } from '../../packages/fresh-ui/registry/components/ui/desktop-update-prompt.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';

const KINDS: readonly DesktopDialogKind[] = ['alert', 'confirm', 'prompt'];
const NOTIFICATION: DesktopNotificationRequest = {
  title: 'Build complete',
  body: 'Northwind 1.4.0 is ready to install.',
  tag: 'build',
};

function describe(result: DesktopDialogResult): string {
  if (result.kind === 'confirm') return 'confirm:' + String(result.confirmed);
  if (result.kind === 'prompt') return 'prompt:' + String(result.value);
  return 'alert';
}

/** Same source renders to SSR and hydrates; every host port records into visible outputs. */
export function DesktopLifecycleExamples() {
  const [requests, setRequests] = useState<string[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [notifications, setNotifications] = useState<string[]>([]);
  const [restarts, setRestarts] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const request = (value: DesktopDialogRequest) =>
    setRequests((
      all,
    ) => [...all, value.kind + ':' + value.message + ':' + (value.defaultValue ?? '')]);
  const result = (value: DesktopDialogResult) => setResults((all) => [...all, describe(value)]);
  const notify = (value: DesktopNotificationRequest) =>
    setNotifications((all) => [...all, value.title + ':' + (value.tag ?? '')]);
  return (
    <main id='desktop-lifecycle' data-hydrated={hydrated ? 'true' : undefined}>
      <h1>Desktop lifecycle examples</h1>
      <Button id='before-lifecycle' type='button'>Before desktop lifecycle</Button>
      <section aria-label='Dialog requests' id='dialog-requests'>
        <DesktopDialog
          message='Save changes before closing?'
          defaultValue='Draft'
          onRequest={request}
          onResult={result}
        />
        <DesktopDialog message='No desktop controller' disabled onRequest={request} />
      </section>
      <div id='dialog-surfaces' style={{ display: 'grid', gap: '24px' }}>
        {KINDS.map((kind) => (
          <section key={kind} aria-label={'Dialog surface ' + kind} id={'surface-' + kind}>
            <DesktopDialog
              kind={kind}
              title={kind === 'prompt'
                ? 'Rename project'
                : kind === 'confirm'
                ? 'Discard changes?'
                : 'Export finished'}
              message={kind === 'prompt'
                ? 'Choose a name for the copy.'
                : kind === 'confirm'
                ? 'Unsaved edits to this layout will be lost.'
                : 'The report was saved to Downloads.'}
              defaultValue='Northwind'
              confirmLabel={kind === 'prompt' ? 'Rename' : kind === 'confirm' ? 'Discard' : 'OK'}
              onRequest={request}
              onResult={result}
            />
          </section>
        ))}
        <section aria-label='Dialog surface disabled' id='surface-disabled'>
          <DesktopDialog
            kind='confirm'
            title='Discard changes?'
            message='Unavailable without a controller.'
            disabled
            onResult={result}
          />
        </section>
      </div>
      <output aria-label='Dialog requests emitted'>{requests.join('|')}</output>
      <output aria-label='Dialog results emitted'>{results.join('|')}</output>
      <div id='notifications' style={{ display: 'grid', gap: '24px', marginBlock: '24px' }}>
        <div id='notification-action'>
          <DesktopNotification notification={NOTIFICATION} actionLabel='View' onRequest={notify} />
        </div>
        <div id='notification-read-only'>
          <DesktopNotification notification={NOTIFICATION} action={false} onRequest={notify} />
        </div>
        <div id='notification-disabled'>
          <DesktopNotification
            notification={{ title: 'Unavailable' }}
            disabled
            onRequest={notify}
          />
        </div>
      </div>
      <output aria-label='Notifications requested'>{notifications.join('|')}</output>
      <div id='updates' style={{ display: 'grid', gap: '24px', marginBlock: '24px' }}>
        <div id='update-automatic'>
          <DesktopUpdatePrompt
            event={{ applyMode: 'automatic', version: '1.4.0' }}
            onRestart={() => setRestarts((count) => count + 1)}
          />
        </div>
        <div id='update-passive'>
          <DesktopUpdatePrompt event={{ applyMode: 'automatic', version: '1.4.0' }} />
        </div>
        <div id='update-manual'>
          <DesktopUpdatePrompt
            event={{
              applyMode: 'manual',
              version: '1.4.0',
              manualUpdateUrl: 'https://example.com/northwind-setup.exe',
            }}
          />
        </div>
      </div>
      <output aria-label='Restarts requested'>{String(restarts)}</output>
      <Button id='after-lifecycle' type='button'>After desktop lifecycle</Button>
    </main>
  );
}
