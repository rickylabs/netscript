import { assert, assertEquals, assertMatch } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { FRESH_UI_CORE_REGISTRY_CONTENT } from '../../../../registry.generated.ts';
import {
  PromptInput,
  type PromptInputProps,
  shouldSubmitPromptKey,
} from '../../../../registry/components/ui/prompt-input.tsx';

interface VNodeLike {
  type: unknown;
  props: Record<string, unknown>;
}

function vnodeProps(value: unknown): Record<string, unknown> {
  assert(value && typeof value === 'object' && 'props' in value, 'expected a vnode');
  return (value as VNodeLike).props;
}

function classes(value: unknown): string[] {
  return typeof value === 'string' ? value.split(' ').filter(Boolean) : [];
}

const MODELS = [{ id: 'opus', label: 'Opus 5', provider: 'Anthropic' }];

Deno.test('PromptInput renders a form with field, capabilities, and send', () => {
  const v = PromptInput({
    placeholder: 'Ask the gateway…',
    models: MODELS,
    model: 'opus',
    onResearchChange: () => undefined,
    onGroundingChange: () => undefined,
  });
  assert(classes(vnodeProps(v).class).includes('ns-prompt-input'), 'base class');
  const json = JSON.stringify(v);
  assert(json.includes('ns-prompt-input__field'), 'textarea field');
  assert(json.includes('Ask the gateway…'), 'placeholder');
  assert(json.includes('Deep research') && json.includes('Grounding'), 'toggle pills');
  assert(json.includes('ns-prompt-input__send'), 'send button');
});

Deno.test('PromptInput wires aria-pressed toggle pills', () => {
  const json = JSON.stringify(PromptInput({
    grounding: true,
    research: false,
    onResearchChange: () => undefined,
    onGroundingChange: () => undefined,
  }));
  assert(json.includes('aria-pressed'), 'pills expose aria-pressed');
  assert(json.includes('Deep research') && json.includes('Grounding'), 'both toggle pills');
});

Deno.test('PromptInput minimal configuration renders no inert toolbar affordances', () => {
  const json = JSON.stringify(PromptInput({}));
  assert(!json.includes('Attach file'));
  assert(!json.includes('Capture screenshot'));
  assert(!json.includes('Voice input'));
  assert(!json.includes('Deep research'));
  assert(!json.includes('Grounding'));
});

Deno.test('PromptInput renders only supplied action capabilities', () => {
  const json = JSON.stringify(PromptInput({ onAttach: () => undefined, onVoice: () => undefined }));
  assert(json.includes('Attach file'));
  assert(json.includes('Voice input'));
  assert(!json.includes('Capture screenshot'));
});

Deno.test('PromptInput mod-enter submits and composition never submits', () => {
  const event = {
    key: 'Enter',
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    keyCode: 13,
    isComposing: false,
  };
  assertEquals(shouldSubmitPromptKey(event, 'mod-enter'), true);
  assertEquals(shouldSubmitPromptKey({ ...event, isComposing: true }, 'mod-enter'), false);
  assertEquals(shouldSubmitPromptKey({ ...event, ctrlKey: false }, 'mod-enter'), false);
  assert(
    JSON.stringify(PromptInput({ submitKey: 'mod-enter' })).includes('Control+Enter Meta+Enter'),
  );
});

Deno.test('PromptInput busy state blocks duplicate submit and exposes Stop', () => {
  const form = PromptInput({ busy: true, onStop: () => undefined, onSubmit: () => undefined });
  const json = JSON.stringify(form);
  assert(json.includes('Stop generating'));
  assert(!json.includes('aria-label":"Send"'));
});

Deno.test('PromptInput without onSubmit puts its settings into the form', () => {
  const html = render(
    <PromptInput models={MODELS} model='opus' grounding method='post' action='/chat' />,
  );
  assertMatch(html, /<input type="hidden" name="model" value="opus"/);
  assertMatch(html, /<input type="hidden" name="grounding" value="true"/);
  assertMatch(html, /<textarea[^>]* name="message"/);
  assert(!html.includes('name="research"'), 'a toggle that is off sends nothing');
  assert(!render(<PromptInput models={MODELS} onSubmit={() => {}} />).includes('type="hidden"'));
});

Deno.test('PromptInput shows and sends the same model', () => {
  const models = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Bravo' }];
  for (
    const [model, id, label] of [
      [undefined, 'a', 'Alpha'],
      ['retired', 'a', 'Alpha'],
      ['b', 'b', 'Bravo'],
    ] as const
  ) {
    const html = render(<PromptInput models={models} model={model} />);
    assertMatch(html, new RegExp(`name="model" value="${id}"`));
    assertMatch(html, new RegExp(`<summary[^>]*><span[^>]*>${label}</span></summary>`));
    assertMatch(html, new RegExp(`aria-selected="true"[^>]*><span[^>]*><span[^>]*>${label}<`));
    assertEquals(submittedModel({ models, model }), id);
  }
  assertEquals(submittedModel({ model: 'standalone' }), 'standalone');
});

/** The model that `onSubmit` gets for a text. */
function submittedModel(props: Pick<PromptInputProps, 'models' | 'model'>): string | undefined {
  let sent: string | undefined;
  const form = PromptInput({ ...props, onSubmit: (_text, { model }) => sent = model });
  // Compiled JSX has the name of the listener in lower case.
  const submit = vnodeProps(form).onsubmit as (event: unknown) => void;
  submit({
    currentTarget: { elements: { namedItem: () => ({ value: 'Hello' }) } },
    preventDefault: () => {},
  });
  return sent;
}

Deno.test('PromptInput can start with a text', () => {
  const html = render(<PromptInput defaultText='A <draft>' />);
  assertMatch(html, />A &lt;draft><\/textarea>/);
});

Deno.test('PromptInput keeps its field usable while busy', () => {
  const html = render(<PromptInput busy />);
  assertMatch(html, /^<form[^>]* aria-busy="true"/);
  assert(!/<textarea[^>]* disabled/.test(html), 'the focus and the text stay');
  assertMatch(html, /<button[^>]* aria-label="Send" disabled/);
});

Deno.test('PromptInput omits the model picker when no models given', () => {
  const json = JSON.stringify(PromptInput({}));
  assert(!json.includes('ns-model-selector'), 'no picker without models');
  assert(json.includes('ns-prompt-input__field'), 'field still present');
});

Deno.test('PromptInput field CSS auto-grows with the existing height bounds', () => {
  const css = FRESH_UI_CORE_REGISTRY_CONTENT['registry/components/ui/prompt-input.css'];
  assert(css.includes('field-sizing: content;'), 'textarea uses CSS-native auto-grow');
  assert(css.includes('min-height: var(--ns-control-h);'), 'one-line minimum remains');
  assert(css.includes('max-height: 12rem;'), 'growth cap remains');
});
