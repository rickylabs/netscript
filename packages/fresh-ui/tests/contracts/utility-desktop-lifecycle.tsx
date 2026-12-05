import { DesktopDialog } from '../../registry/components/ui/desktop-dialog.tsx';
import { DesktopNotification } from '../../registry/components/ui/desktop-notification.tsx';
import { DesktopUpdatePrompt } from '../../registry/components/ui/desktop-update-prompt.tsx';
import DesktopOnly from '../../registry/islands/DesktopOnly.tsx';
import type { ContractKeyboardFixture, ContractRenderFixture } from './style-provider.ts';

const dialogKinds = ['alert', 'confirm', 'prompt'] as const;

/** Real SSR renders of every shipped Desktop lifecycle branch; none touches a native bridge. */
export const desktopLifecycleFixtures: readonly ContractRenderFixture[] = [
  ...[false, true].map((disabled) => ({
    component: 'desktop-dialog',
    scenario: `requests/${disabled ? 'disabled' : 'ready'}`,
    props: ['message', 'defaultValue', 'disabled', 'onRequest'],
    parts: ['copy', 'title', 'message', 'actions', 'action'],
    attributes: ['data-state'],
    render: () => (
      <DesktopDialog
        message='Save changes before closing?'
        defaultValue='Draft'
        disabled={disabled}
        onRequest={() => {}}
      />
    ),
  })),
  ...dialogKinds.flatMap((kind) =>
    [false, true].map((disabled) => ({
      component: 'desktop-dialog',
      scenario: `surface/${kind}/${disabled ? 'disabled' : 'rest'}`,
      props: [
        'kind',
        'state',
        'message',
        'defaultValue',
        'title',
        'confirmLabel',
        'cancelLabel',
        'disabled',
        'onResult',
      ],
      parts: [
        'desktop-dialog',
        'copy',
        'title',
        'message',
        'actions',
        'action',
        ...(kind === 'prompt' ? ['input'] : []),
      ],
      attributes: ['data-kind', 'data-state'],
      render: () => (
        <DesktopDialog
          kind={kind}
          title='Rename project'
          message='Choose a name for the copy.'
          defaultValue='Northwind'
          disabled={disabled}
          onResult={() => {}}
        />
      ),
    }))
  ),
  ...[false, true].flatMap((disabled) =>
    [true, false].map((action) => ({
      component: 'desktop-notification',
      scenario: `${disabled ? 'disabled' : 'rest'}/${action ? 'action' : 'read-only'}`,
      props: [
        'state',
        'action',
        'actionLabel',
        'notification',
        'disabled',
        'onRequest',
      ],
      parts: ['icon', 'copy', 'title', 'body', ...(action ? ['action'] : [])],
      attributes: ['data-state'],
      render: () => (
        <DesktopNotification
          notification={{
            title: 'Build complete',
            body: 'Northwind 1.4.0 is ready to install.',
            icon: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
          }}
          action={action}
          actionLabel='View'
          disabled={disabled}
          onRequest={() => {}}
        />
      ),
    }))
  ),
  {
    component: 'desktop-notification',
    scenario: 'title-only',
    props: ['notification'],
    parts: ['copy', 'title', 'action'],
    attributes: ['data-state'],
    render: () => <DesktopNotification notification={{ title: 'Complete' }} />,
  },
  ...[true, false].map((restart) => ({
    component: 'update-prompt',
    scenario: `automatic/${restart ? 'restart' : 'passive'}`,
    props: ['state', 'event', ...(restart ? ['onRestart'] : [])],
    parts: ['copy', 'title', 'description', ...(restart ? ['action'] : [])],
    attributes: ['data-state'],
    render: () => (
      <DesktopUpdatePrompt
        event={{ applyMode: 'automatic', version: '1.4.0' }}
        onRestart={restart ? () => {} : undefined}
      />
    ),
  })),
  {
    component: 'update-prompt',
    scenario: 'manual/installer',
    props: ['state', 'event'],
    parts: ['copy', 'title', 'description', 'action'],
    attributes: ['data-state'],
    render: () => (
      <DesktopUpdatePrompt
        event={{
          applyMode: 'manual',
          version: '1.4.0',
          manualUpdateUrl: 'https://example.com/northwind-setup.exe',
        }}
      />
    ),
  },
  {
    component: 'desktop-only',
    scenario: 'browser fallback',
    props: ['children', 'fallback'],
    render: () => <DesktopOnly fallback='Browser'>Desktop</DesktopOnly>,
    contextOnly: true,
    expectedHtml: 'Browser',
  },
  {
    component: 'desktop-only',
    scenario: 'browser default renders nothing',
    props: ['children', 'bindingName'],
    render: () => <DesktopOnly bindingName='custom'>Desktop</DesktopOnly>,
    contextOnly: true,
    expectedHtml: '',
  },
];

/** Browser keypress scenarios; native OS dialogs and notifications are outside this proof. */
export const desktopLifecycleKeyboard: readonly ContractKeyboardFixture[] = [
  {
    component: 'desktop-dialog',
    scenario: 'desktop-dialog/request-intents',
    keys: ['Tab', 'Shift+Tab', 'Enter', 'Space'],
    expectation:
      'Each native request control emits exactly one onRequest intent and never an onResult outcome.',
  },
  {
    component: 'desktop-dialog',
    scenario: 'desktop-dialog/surface-results',
    keys: ['Tab', 'Shift+Tab', 'Enter', 'Escape'],
    expectation:
      'Alert, confirm and prompt surfaces report native-shaped outcomes through onResult only; Escape reports the cancel result.',
  },
  {
    component: 'desktop-notification',
    scenario: 'desktop-notification/explicit-request',
    keys: ['Tab', 'Enter', 'Space'],
    expectation:
      'Only an explicit activation passes the unchanged notification to onRequest; read-only previews have no stop.',
  },
  {
    component: 'update-prompt',
    scenario: 'update-prompt/branch-actions',
    keys: ['Tab', 'Enter'],
    expectation:
      'The automatic branch restart button calls onRestart once; the manual branch is a native installer link.',
  },
];
