import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { componentContracts } from '../../contracts.ts';
import {
  DesktopDialog,
  type DesktopDialogRequest,
  type DesktopDialogResult,
} from '../../registry/components/ui/desktop-dialog.tsx';
import {
  DesktopNotification,
  type DesktopNotificationRequest,
} from '../../registry/components/ui/desktop-notification.tsx';
import { DesktopUpdatePrompt } from '../../registry/components/ui/desktop-update-prompt.tsx';
import DesktopOnly, { isDesktopBindingAvailable } from '../../registry/islands/DesktopOnly.tsx';
import { renderedElements, renderViolations } from './contract-render.ts';
import { desktopLifecycleFixtures } from './utility-desktop-lifecycle.tsx';

const contractFor = (name: string) =>
  componentContracts.components.find((contract) => contract.name === name)!;

// The shipped request-control markup from before the audit; title/message parts are additive.
const LEGACY_REQUESTS =
  '<section class="ns-desktop-dialog" data-scope="desktop-dialog" data-part="root" data-state="ready"><div class="ns-desktop-dialog__copy" data-scope="desktop-dialog" data-part="copy"><strong>Native dialogs</strong><span>Continue?</span></div><div class="ns-desktop-dialog__actions" data-scope="desktop-dialog" data-part="actions" role="group"><button type="button" class="ns-desktop-dialog__action" data-scope="desktop-dialog" data-dialog-kind="alert" data-part="action">alert</button><button type="button" class="ns-desktop-dialog__action" data-scope="desktop-dialog" data-dialog-kind="confirm" data-part="action">confirm</button><button type="button" class="ns-desktop-dialog__action" data-scope="desktop-dialog" data-dialog-kind="prompt" data-part="action">prompt</button></div></section>';

const normalize = (html: string) =>
  html.replace(/\s+>/g, '>').replace(/<(\w+)\s+/g, '<$1 ').replace(
    / data-scope="desktop-dialog" data-part="(?:title|message)"/g,
    '',
  );

Deno.test('Desktop lifecycle renders enforce every declared axis and reject undeclared additions', () => {
  for (const fixture of desktopLifecycleFixtures.filter((fixture) => !fixture.contextOnly)) {
    const contract = contractFor(fixture.component);
    const html = render(<>{fixture.render!()}</>);
    assertEquals(renderViolations(contract, fixture, html), [], fixture.scenario);
    for (const attr of ['data-surprise', 'data-x-undeclared']) {
      assert(
        renderViolations(
          contract,
          fixture,
          html.replace('data-part="root"', `data-part="root" ${attr}="true"`),
        ).some((error) => error.includes('undeclared attribute')),
        `${fixture.scenario} accepts ${attr}`,
      );
    }
    assert(
      renderViolations(contract, fixture, html.replace('data-part="copy"', 'data-part="unknown"'))
        .some((error) => error.includes('part')),
    );
    assert(
      renderViolations(contract, fixture, html.replace('data-state="', 'data-state="invalid-'))
        .some((error) => error.includes('invalid')),
    );
  }
});

// Callback payloads are proven by real keypresses in the browser suite
// (tools/fresh-ui-browser/gap-tests/desktop-lifecycle.spec.ts); precompiled JSX keeps element
// handlers out of reach here, so these tests lock markup and the absence of render effects.
Deno.test('DesktopDialog request controls keep the shipped markup and never emit on render', () => {
  const requests: DesktopDialogRequest[] = [];
  const results: DesktopDialogResult[] = [];
  const html = render(
    <DesktopDialog
      message='Continue?'
      defaultValue='yes'
      onRequest={(request) => requests.push(request)}
      onResult={(result) => results.push(result)}
    />,
  );
  assertEquals(normalize(html), normalize(LEGACY_REQUESTS));
  assertEquals([requests, results], [[], []]);
  assertEquals(html.includes('<dialog'), false);
  assertEquals(html.includes('data-kind='), false);
});

Deno.test('DesktopDialog surfaces wire a named native dialog with one primary action', () => {
  for (const kind of ['alert', 'confirm', 'prompt'] as const) {
    const requests: DesktopDialogRequest[] = [];
    const results: DesktopDialogResult[] = [];
    const html = render(
      <DesktopDialog
        kind={kind}
        message='Choose a name.'
        defaultValue='Draft'
        onRequest={(request) => requests.push(request)}
        onResult={(result) => results.push(result)}
      />,
    );
    const elements = renderedElements(html);
    const part = (name: string) => elements.filter((element) => element['data-part'] === name);
    const [root] = part('root');
    assertEquals([root['data-kind'], root['data-state']], [kind, 'rest']);
    const [dialog] = part('desktop-dialog');
    assertEquals(dialog.open, '');
    assertEquals([dialog['aria-labelledby'], dialog['aria-describedby']], [
      part('title')[0].id,
      part('message')[0].id,
    ]);
    assertEquals(part('input').length, kind === 'prompt' ? 1 : 0);
    if (kind === 'prompt') {
      assertEquals(part('input')[0].value, 'Draft');
      assertEquals(part('input')[0]['aria-labelledby'], part('message')[0].id);
    }
    assertEquals(part('action').map((action) => action.type), [
      ...(kind === 'alert' ? [] : ['button']),
      'submit',
    ]);
    assertStringIncludes(
      html,
      kind === 'alert'
        ? '>OK</button>'
        : kind === 'confirm'
        ? '>Confirm</button>'
        : '>Submit</button>',
    );
    assertEquals(html.includes('data-dialog-kind'), false);
    assertEquals([requests, results], [[], []], 'no outcome or intent on render');
  }
  const labelled = render(
    <DesktopDialog
      kind='confirm'
      title='Discard changes?'
      message='Edits will be lost.'
      confirmLabel='Discard'
      cancelLabel='Keep editing'
    />,
  );
  for (const text of ['>Discard changes?</h2>', '>Discard</button>', '>Keep editing</button>']) {
    assertStringIncludes(labelled, text);
  }
});

Deno.test('DesktopDialog disabled surfaces disable every control', () => {
  const html = render(<DesktopDialog kind='prompt' message='Off' disabled />);
  const elements = renderedElements(html);
  assertStringIncludes(html, 'data-state="disabled"');
  const controls = elements.filter((element) =>
    element['data-part'] === 'action' || element['data-part'] === 'input'
  );
  assertEquals(controls.length, 3);
  for (const control of controls) assert(control.disabled !== undefined);
});

Deno.test('DesktopNotification keeps its shipped preview and gains an optional labelled action', () => {
  const notification: DesktopNotificationRequest = { title: 'Build', body: 'Ready', tag: 't' };
  const requests: DesktopNotificationRequest[] = [];
  const shipped = render(
    <DesktopNotification notification={notification} onRequest={(n) => requests.push(n)} />,
  );
  assertStringIncludes(shipped, '>Notify me</button>');
  assertEquals(requests, []);
  const labelled = render(<DesktopNotification notification={notification} actionLabel='View' />);
  assertStringIncludes(labelled, '>View</button>');
  const readOnly = render(<DesktopNotification notification={notification} action={false} />);
  assertEquals(readOnly.includes('<button'), false);
  assertEquals(readOnly.includes('data-part="action"'), false);
});

Deno.test('DesktopUpdatePrompt keeps both SDK ready-event branches and the restart port', () => {
  let restarts = 0;
  const automatic = render(
    <DesktopUpdatePrompt
      event={{ applyMode: 'automatic', version: '2.0.0' }}
      onRestart={() => restarts++}
    />,
  );
  assertStringIncludes(automatic, 'data-state="automatic"');
  assertStringIncludes(automatic, '>Restart now</button>');
  const passive = render(
    <DesktopUpdatePrompt event={{ applyMode: 'automatic', version: '2.0.0' }} />,
  );
  assertEquals(passive.includes('<button'), false);
  const manual = render(
    <DesktopUpdatePrompt
      event={{ applyMode: 'manual', version: '2.0.0', manualUpdateUrl: 'https://example.com/x' }}
      onRestart={() => restarts++}
    />,
  );
  assertStringIncludes(manual, 'data-state="manual"');
  assertStringIncludes(manual, 'href="https://example.com/x"');
  assertEquals(manual.includes('<button'), false);
  assertEquals(restarts, 0);
});

Deno.test('DesktopOnly renders its fallback on the server and detects only a callable binding', () => {
  assertEquals(render(<DesktopOnly fallback='Browser'>Desktop</DesktopOnly>), 'Browser');
  assertEquals(render(<DesktopOnly>Desktop</DesktopOnly>), '');
  assertEquals(isDesktopBindingAvailable('rpc', {}), false);
  assertEquals(isDesktopBindingAvailable('rpc', { bindings: { rpc: 'value' } }), false);
  assertEquals(isDesktopBindingAvailable('rpc', { bindings: { rpc: () => {} } }), true);
  assertEquals(isDesktopBindingAvailable('other', { bindings: { rpc: () => {} } }), false);
});
